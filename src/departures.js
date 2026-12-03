// -----------------------------------------------------------------------------
// Next departures of a board: real time first, timetable as a fallback.
//
// The GTFS-RT trip updates cover the trips running in the coming hour or so,
// and an update only lists some of the stops of its trip. As the GTFS-RT
// specification says, a stop without an update inherits the delay of the
// closest previous stop that has one. A board lists:
//   1. the departures predicted at its station (any quay) by the feed;
//   2. the scheduled departures of the trips the feed tracks without an
//      update at this station, shifted by the delay propagated from the
//      previous stop (no previous update: no information, the timetable);
//   3. the scheduled departures of the trips the feed does not know about
//      (later trips, a feed temporarily down...).
//
// Pure functions over the parsed feeds: no network, no clock (the caller
// passes `now`), fully covered by the tests.
// -----------------------------------------------------------------------------

import { serviceDate, serviceDayStart } from './gtfs/time.js';

// How late a trip may run: the timetable is read from this far back.
const MAX_DELAY_SECONDS = 3600;
// A trip id runs every day: real-time data only concerns the passage of the
// trip close to its prediction, never the same trip on another day.
const SAME_PASSAGE_SECONDS = 6 * 3600;
const samePassage = (a, b) => Math.abs(a - b) < SAME_PASSAGE_SECONDS;

/**
 * Index the decoded trip-update feeds by station and by trip.
 *
 * @param {import('./gtfs/static.js').Network} network
 * @param {{ tripUpdates: object[] }[]} feeds decoded GTFS-RT feeds
 * @returns {{ byStation: Map<string, object[]>, trips: Map<string, object[]> }}
 *   `trips`: the timed stop updates of each trip, in stop sequence order.
 */
export function buildRealtimeIndex(network, feeds) {
  const byStation = new Map();
  const trips = new Map();
  for (const feed of feeds) {
    for (const update of feed.tripUpdates) {
      const tripId = update.trip.tripId;
      if (!tripId) continue;
      const staticTrip = network.trip(tripId);
      const routeId = update.trip.routeId || staticTrip?.routeId;
      const directionId =
        staticTrip?.directionId ??
        (update.trip.directionId === null ? null : String(update.trip.directionId));
      const stops = [];
      for (const stop of update.stopTimeUpdates) {
        if (!stop.stopId) continue;
        const event = stop.departure?.time ? stop.departure : stop.arrival;
        const entry = {
          tripId,
          routeId,
          directionId,
          headsign: staticTrip?.headsign ?? '',
          stopId: stop.stopId,
          stopSequence: stop.stopSequence,
          skipped: stop.skipped,
          time: event?.time ?? null,
          delay: event?.delay ?? null,
        };
        stops.push(entry);
        if (stop.skipped || !entry.time || !routeId) continue;
        const stationId = network.stationOfQuay(stop.stopId) ?? stop.stopId;
        if (!byStation.has(stationId)) byStation.set(stationId, []);
        byStation.get(stationId).push(entry);
      }
      stops.sort((a, b) => (a.stopSequence ?? 0) - (b.stopSequence ?? 0));
      trips.set(tripId, stops);
    }
  }
  return { byStation, trips };
}

/**
 * Delay (seconds) of a timed stop update: the one the feed gives, otherwise
 * its predicted time minus the scheduled time of the trip at that stop, on
 * the service day closest to the prediction. Null when unknown.
 */
function updateDelay(network, update) {
  if (update.delay !== null) return update.delay;
  if (!update.time) return null;
  const seconds = network.scheduledSecondsAt(update.tripId, update.stopId, update.stopSequence);
  if (seconds === null) return null;
  let best = null;
  for (const offset of [-1, 0]) {
    const scheduled = serviceDayStart(serviceDate(update.time * 1000, offset)) + seconds;
    const delay = update.time - scheduled;
    if (best === null || Math.abs(delay) < Math.abs(best)) best = delay;
  }
  return best;
}

/**
 * Next departures of a board, soonest first.
 *
 * @param {import('./gtfs/static.js').Network} network
 * @param {{ byStation: Map<string, object[]>, trips: Map<string, object[]> }} realtime
 * @param {{ stationId: string, routeId: string, directionId: string }} board
 * @param {number} nowSeconds epoch seconds
 * @param {{ limit?: number }} [options]
 * @returns {{ tripId: string, time: number, minutes: number, headsign: string,
 *   realtime: boolean, delay: number|null }[]}
 */
export function nextDepartures(network, realtime, board, nowSeconds, { limit = 6 } = {}) {
  // A vehicle due "now" is still at the platform for a few seconds.
  const from = nowSeconds - 30;
  const route = network.routes.get(board.routeId);
  const fallbackHeadsign = route?.longName ?? '';
  // Trip id → predicted time at the station (even when already passed).
  const predicted = new Map();
  const departures = [];

  // 1. Predicted at the station.
  for (const entry of realtime.byStation.get(board.stationId) ?? []) {
    if (entry.routeId !== board.routeId) continue;
    // An added trip unknown to the timetable may not carry its direction.
    if (entry.directionId !== null && entry.directionId !== board.directionId) continue;
    if (predicted.has(entry.tripId)) continue;
    predicted.set(entry.tripId, entry.time);
    if (entry.time < from) continue;
    departures.push({
      tripId: entry.tripId,
      time: entry.time,
      headsign: entry.headsign || fallbackHeadsign,
      realtime: true,
      delay: updateDelay(network, entry),
    });
  }

  // 2. and 3. From the timetable, shifted when the trip is tracked.
  const scheduled = network.scheduledDepartures(board, from - MAX_DELAY_SECONDS, {
    horizonSeconds: 2 * 24 * 3600,
    limit: Infinity,
  });
  for (const entry of scheduled) {
    if (predicted.has(entry.tripId) && samePassage(predicted.get(entry.tripId), entry.time)) {
      continue;
    }
    let updates = realtime.trips.get(entry.tripId) ?? [];
    if (!updates.some((u) => u.time && samePassage(u.time, entry.time))) updates = [];
    // A skipped stop: the vehicle does not stop here.
    if (updates.some((u) => u.skipped && u.stopSequence === entry.stopSequence)) continue;
    const previous = updates
      .filter((u) => u.time && !u.skipped && (u.stopSequence ?? 0) < entry.stopSequence)
      .at(-1);
    const delay = previous ? updateDelay(network, previous) : null;
    const time = entry.time + (delay ?? 0);
    if (time < from) continue;
    departures.push({
      tripId: entry.tripId,
      time,
      headsign: entry.headsign || fallbackHeadsign,
      realtime: delay !== null,
      delay,
    });
    if (departures.length >= limit * 4) break;
  }

  return departures
    .sort((a, b) => a.time - b.time)
    .slice(0, limit)
    .map((departure) => ({
      ...departure,
      minutes: Math.max(0, Math.floor((departure.time - nowSeconds) / 60)),
    }));
}

/**
 * The traffic alerts concerning a board, active at `nowSeconds`: those naming
 * its line, one of the station's quays (or the station itself), or the whole
 * network.
 *
 * @param {import('./gtfs/static.js').Network} network
 * @param {object[]} alerts decoded GTFS-RT alerts
 * @param {{ stationId: string, routeId: string }} board
 * @param {number} nowSeconds
 */
export function alertsForBoard(network, alerts, board, nowSeconds) {
  const quays = new Set(network.stations.get(board.stationId)?.quays ?? []);
  quays.add(board.stationId);
  return alerts.filter((alert) => {
    const active =
      alert.activePeriods.length === 0 ||
      alert.activePeriods.some(
        (period) =>
          (!period.start || period.start <= nowSeconds) &&
          (!period.end || period.end >= nowSeconds),
      );
    if (!active) return false;
    return (
      alert.networkWide ||
      alert.routeIds.includes(board.routeId) ||
      alert.stopIds.some((stopId) => quays.has(stopId))
    );
  });
}

/**
 * One-line text of an alert: its header, or the start of its description.
 * @param {{ header: string, description: string }} alert
 * @param {number} [maxLength]
 */
export function alertText(alert, maxLength = 255) {
  const text = (alert.header || alert.description || '').replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}
