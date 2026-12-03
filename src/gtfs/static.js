// -----------------------------------------------------------------------------
// GTFS static feed: the Astuce network (lines, stations, timetables).
//
// The archive is parsed once (at startup from the /data cache, then after each
// daily download) into a compact in-memory index:
//   - stations (GTFS parent stations) and their quays (the stop points);
//   - lines (GTFS routes) and trips (line, direction, headsign, service);
//   - per quay, the scheduled departures as an Int32Array of
//     [tripIndex, secondsSinceServiceDayStart, stopSequence] triplets — the
//     ~600,000 rows of stop_times.txt then fit in a few megabytes.
//
// A "board" is what the user follows: one line, in one direction, at one
// station (all its quays).
// -----------------------------------------------------------------------------

import { forEachCsvRow } from './csv.js';
import { readZip } from './zip.js';
import { parseGtfsTime, serviceDate, serviceDayStart, serviceWeekday } from './time.js';

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
// stop_times.txt pickup_type: 1 = no pickup (the last stop of a trip).
const NO_PICKUP = '1';
// calendar_dates.txt exception_type.
const SERVICE_ADDED = '1';
const SERVICE_REMOVED = '2';
// Values per stop time in the packed arrays: trip index, seconds, sequence.
const STRIDE = 3;

/**
 * Lowercase, accent-free, punctuation-free form of a name, for searching.
 * @param {string} value
 */
export function normalizeName(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export class Network {
  constructor() {
    this.feedVersion = '';
    this.routes = new Map();
    this.stations = new Map();
    this.quayStation = new Map();
    this.tripIndex = new Map();
    this.trips = [];
    this.stopTimes = new Map();
    this.calendar = new Map();
    this.calendarDates = new Map();
    this._boardsCache = new Map();
    this._boardEntriesCache = new Map();
    this._activeCache = new Map();
  }

  get stationCount() {
    return this.stations.size;
  }

  get routeCount() {
    return this.routes.size;
  }

  /** The static trip behind a trip_id, or undefined. */
  trip(tripId) {
    const index = this.tripIndex.get(tripId);
    return index === undefined ? undefined : this.trips[index];
  }

  /** The station a quay (stop point) belongs to. */
  stationOfQuay(quayId) {
    return this.quayStation.get(quayId);
  }

  /**
   * Stations whose name (or stop code) matches the query: the exact name when
   * one exists, the names containing it otherwise.
   * @param {string} query
   * @param {number} [limit]
   */
  findStations(query, limit = 10) {
    const wanted = normalizeName(query);
    if (!wanted) return [];
    const exact = [];
    const partial = [];
    for (const station of this.stations.values()) {
      if (station.quays.length === 0) continue;
      if (station.searchName === wanted || normalizeName(station.code) === wanted) {
        exact.push(station);
      } else if (station.searchName.includes(wanted)) {
        partial.push(station);
      }
    }
    const byName = (a, b) => a.name.localeCompare(b.name, 'fr') || a.id.localeCompare(b.id);
    return (exact.length > 0 ? exact : partial).sort(byName).slice(0, limit);
  }

  /**
   * Lines whose short name matches one of the wanted names (case and accent
   * insensitive: "metro" matches "Métro").
   * @param {string[]} names
   */
  routeIdsMatching(names) {
    const wanted = new Set(names.map(normalizeName).filter(Boolean));
    const ids = new Set();
    for (const route of this.routes.values()) {
      if (wanted.has(normalizeName(route.shortName))) ids.add(route.id);
    }
    return ids;
  }

  /**
   * The boards (line + direction) serving a station, with their most frequent
   * destinations first.
   * @param {string} stationId
   */
  boardsAtStation(stationId) {
    if (this._boardsCache.has(stationId)) return this._boardsCache.get(stationId);
    const station = this.stations.get(stationId);
    const boards = new Map();
    for (const quayId of station?.quays ?? []) {
      const entries = this.stopTimes.get(quayId);
      if (!entries) continue;
      for (let i = 0; i < entries.length; i += STRIDE) {
        const trip = this.trips[entries[i]];
        const key = `${trip.routeId}|${trip.directionId}`;
        if (!boards.has(key)) {
          boards.set(key, {
            stationId,
            routeId: trip.routeId,
            directionId: trip.directionId,
            headsignCounts: new Map(),
          });
        }
        const counts = boards.get(key).headsignCounts;
        counts.set(trip.headsign, (counts.get(trip.headsign) ?? 0) + 1);
      }
    }
    const list = [...boards.values()]
      .filter((board) => this.routes.has(board.routeId))
      .map(({ headsignCounts, ...board }) => ({
        ...board,
        headsigns: [...headsignCounts.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'))
          .map(([headsign]) => headsign)
          .filter(Boolean),
      }))
      .sort((a, b) => {
        const ra = this.routes.get(a.routeId);
        const rb = this.routes.get(b.routeId);
        return (
          ra.sortOrder - rb.sortOrder ||
          ra.shortName.localeCompare(rb.shortName, 'fr', { numeric: true }) ||
          a.directionId.localeCompare(b.directionId)
        );
      });
    this._boardsCache.set(stationId, list);
    return list;
  }

  /** Is a GTFS service running on a service date (YYYYMMDD)? */
  isServiceActive(serviceId, date) {
    const cacheKey = `${serviceId}|${date}`;
    if (this._activeCache.has(cacheKey)) return this._activeCache.get(cacheKey);
    let active = false;
    const exception = this.calendarDates.get(serviceId)?.get(date);
    if (exception === SERVICE_ADDED) {
      active = true;
    } else if (exception !== SERVICE_REMOVED) {
      const calendar = this.calendar.get(serviceId);
      active =
        calendar !== undefined &&
        date >= calendar.startDate &&
        date <= calendar.endDate &&
        calendar.days[serviceWeekday(date)];
    }
    this._activeCache.set(cacheKey, active);
    return active;
  }

  // [tripIndex, seconds, stopSequence] triplets of one board, computed once.
  _boardEntries(board) {
    const key = `${board.stationId}|${board.routeId}|${board.directionId}`;
    if (this._boardEntriesCache.has(key)) return this._boardEntriesCache.get(key);
    const selected = [];
    for (const quayId of this.stations.get(board.stationId)?.quays ?? []) {
      const entries = this.stopTimes.get(quayId);
      if (!entries) continue;
      for (let i = 0; i < entries.length; i += STRIDE) {
        const trip = this.trips[entries[i]];
        if (trip.routeId === board.routeId && trip.directionId === board.directionId) {
          selected.push(entries[i], entries[i + 1], entries[i + 2]);
        }
      }
    }
    const packed = Int32Array.from(selected);
    this._boardEntriesCache.set(key, packed);
    return packed;
  }

  /**
   * Scheduled departures of a board after `fromEpoch` (seconds), soonest
   * first.
   * @param {{ stationId: string, routeId: string, directionId: string }} board
   * @param {number} fromEpoch
   * @param {{ horizonSeconds?: number, limit?: number }} [options]
   * @returns {{ tripId: string, time: number, headsign: string, stopSequence: number,
   *   dayStart: number }[]} dayStart: epoch of the service day the time counts from
   */
  scheduledDepartures(board, fromEpoch, { horizonSeconds = 24 * 3600, limit = 10 } = {}) {
    const entries = this._boardEntries(board);
    const until = fromEpoch + horizonSeconds;
    const departures = [];
    // Yesterday's service day still runs after midnight (times past 24:00).
    const lastDay = Math.ceil(horizonSeconds / (24 * 3600));
    for (let dayOffset = -1; dayOffset <= lastDay; dayOffset += 1) {
      const date = serviceDate(fromEpoch * 1000, dayOffset);
      const dayStart = serviceDayStart(date);
      for (let i = 0; i < entries.length; i += STRIDE) {
        const time = dayStart + entries[i + 1];
        if (time < fromEpoch || time > until) continue;
        const trip = this.trips[entries[i]];
        if (!this.isServiceActive(trip.serviceId, date)) continue;
        departures.push({
          tripId: trip.id,
          time,
          headsign: trip.headsign,
          stopSequence: entries[i + 2],
          dayStart,
        });
      }
    }
    departures.sort((a, b) => a.time - b.time);
    return departures.slice(0, limit);
  }

  /**
   * Scheduled time of a trip at one of its stops, in seconds from the start
   * of its service day, or null when the timetable does not have it.
   * @param {string} tripId
   * @param {string} quayId
   * @param {number|null} stopSequence to tell apart two passages at a quay
   */
  scheduledSecondsAt(tripId, quayId, stopSequence) {
    const tripIndex = this.tripIndex.get(tripId);
    const entries = this.stopTimes.get(quayId);
    if (tripIndex === undefined || !entries) return null;
    for (let i = 0; i < entries.length; i += STRIDE) {
      if (entries[i] === tripIndex && (stopSequence === null || entries[i + 2] === stopSequence)) {
        return entries[i + 1];
      }
    }
    return null;
  }
}

// Métro first, then the TEOR (T1...), then the rest in line-number order.
function routeSortOrder(route) {
  const name = normalizeName(route.shortName);
  if (name === 'metro') return 0;
  if (/^t\d+$/.test(name)) return 1;
  if (/^f\d+$/.test(name)) return 2;
  return 3;
}

/**
 * Parse a GTFS archive into a Network.
 * @param {Buffer|Uint8Array} zipBuffer
 */
export function parseGtfs(zipBuffer) {
  const files = readZip(zipBuffer);
  const read = (name) => files.get(name)?.read();
  const network = new Network();

  const feedInfo = read('feed_info.txt');
  if (feedInfo) {
    forEachCsvRow(feedInfo, (row) => {
      network.feedVersion = row.feed_version || row.feed_end_date || '';
    });
  }

  const routes = read('routes.txt');
  if (!routes) throw new Error('Invalid GTFS archive: routes.txt is missing');
  forEachCsvRow(routes, (row) => {
    const route = {
      id: row.route_id,
      shortName: row.route_short_name || row.route_long_name || row.route_id,
      longName: row.route_long_name || '',
      color: /^[0-9a-f]{6}$/i.test(row.route_color) ? row.route_color.toUpperCase() : null,
      type: Number(row.route_type),
    };
    route.sortOrder = routeSortOrder(route);
    network.routes.set(route.id, route);
  });

  const stops = read('stops.txt');
  if (!stops) throw new Error('Invalid GTFS archive: stops.txt is missing');
  const quayRows = [];
  forEachCsvRow(stops, (row) => {
    if (row.location_type === '1') {
      network.stations.set(row.stop_id, {
        id: row.stop_id,
        code: row.stop_code || '',
        name: row.stop_name,
        searchName: normalizeName(row.stop_name),
        quays: [],
      });
    } else if (row.location_type === '' || row.location_type === '0') {
      quayRows.push(row);
    }
  });
  for (const row of quayRows) {
    // A stop point without a parent station is its own station.
    let stationId = row.parent_station;
    if (!stationId || !network.stations.has(stationId)) {
      stationId = row.stop_id;
      network.stations.set(stationId, {
        id: stationId,
        code: row.stop_code || '',
        name: row.stop_name,
        searchName: normalizeName(row.stop_name),
        quays: [],
      });
    }
    network.stations.get(stationId).quays.push(row.stop_id);
    network.quayStation.set(row.stop_id, stationId);
  }

  const trips = read('trips.txt');
  if (!trips) throw new Error('Invalid GTFS archive: trips.txt is missing');
  forEachCsvRow(trips, (row) => {
    if (!network.routes.has(row.route_id)) return;
    network.tripIndex.set(row.trip_id, network.trips.length);
    network.trips.push({
      id: row.trip_id,
      routeId: row.route_id,
      serviceId: row.service_id,
      headsign: row.trip_headsign || '',
      directionId: row.direction_id || '0',
    });
  });

  const stopTimes = read('stop_times.txt');
  if (!stopTimes) throw new Error('Invalid GTFS archive: stop_times.txt is missing');
  const byQuay = new Map();
  forEachCsvRow(stopTimes, (row) => {
    if (row.pickup_type === NO_PICKUP) return;
    const tripIndex = network.tripIndex.get(row.trip_id);
    if (tripIndex === undefined) return;
    const seconds = parseGtfsTime(row.departure_time) ?? parseGtfsTime(row.arrival_time);
    if (seconds === null) return;
    let list = byQuay.get(row.stop_id);
    if (!list) {
      list = [];
      byQuay.set(row.stop_id, list);
    }
    list.push(tripIndex, seconds, Number(row.stop_sequence) || 0);
  });
  for (const [quayId, list] of byQuay) {
    network.stopTimes.set(quayId, Int32Array.from(list));
  }

  const calendar = read('calendar.txt');
  if (calendar) {
    forEachCsvRow(calendar, (row) => {
      network.calendar.set(row.service_id, {
        days: WEEKDAYS.map((day) => row[day] === '1'),
        startDate: row.start_date,
        endDate: row.end_date,
      });
    });
  }
  const calendarDates = read('calendar_dates.txt');
  if (calendarDates) {
    forEachCsvRow(calendarDates, (row) => {
      if (!network.calendarDates.has(row.service_id)) {
        network.calendarDates.set(row.service_id, new Map());
      }
      network.calendarDates.get(row.service_id).set(row.date, row.exception_type);
    });
  }

  return network;
}
