// -----------------------------------------------------------------------------
// Device type: DEPARTURE BOARD
//
// One Gladys device per line and direction followed at a station, like the
// screens at an Astuce stop: "Théâtre des Arts · Métro → Georges Braque".
// Its features:
//   - next_departure       minutes before the next departure (duration);
//   - following_departure  minutes before the one after (duration);
//   - destination          destination shown by the next vehicle (text);
//   - disruption           current traffic alert on the line or station (text).
//
// External ids are built from the GTFS ids of the station, the line and the
// direction (stable from one timetable version to the next), never from
// names. The same ids are stored as device params, so a created device keeps
// working when the user later removes its station from the configuration.
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_FEATURE_UNITS,
} from '@gladysassistant/integration-sdk';
import { alertText } from '../departures.js';

export const DEVICE_TYPE = 'departures';

export const FEATURE = {
  NEXT_DEPARTURE: 'next_departure',
  FOLLOWING_DEPARTURE: 'following_departure',
  DESTINATION: 'destination',
  DISRUPTION: 'disruption',
};

// Device params carrying the board identity.
const PARAM = { STATION: 'station_id', ROUTE: 'route_id', DIRECTION: 'direction_id' };

// The countdown features hold at most one day; a later departure shows 1440.
export const MAX_MINUTES = 1440;

// Text published when there is nothing to show (no departure, no alert).
export const NOTHING = '—';

/**
 * Destination without the trailing town name in capitals the Astuce
 * timetable appends: "Georges Braque GRAND QUEVILLY" → "Georges Braque".
 * @param {string} headsign
 */
export function shortHeadsign(headsign) {
  const short = String(headsign ?? '')
    .replace(/(\s+[A-ZÀ-ÖØ-Þ0-9.'’-]*[A-ZÀ-ÖØ-Þ]{2,}[A-ZÀ-ÖØ-Þ0-9.'’-]*)+$/u, '')
    .trim();
  return short || String(headsign ?? '').trim();
}

/** "Métro → Georges Braque / Technopôle": a line and its main destinations. */
export function boardTitle(network, board) {
  const route = network.routes.get(board.routeId);
  const destinations = [...new Set((board.headsigns ?? []).map(shortHeadsign))].slice(0, 2);
  const line = route?.shortName ?? board.routeId;
  return destinations.length > 0 ? `${line} → ${destinations.join(' / ')}` : line;
}

export function boardPlatformId(board) {
  return `${board.stationId}_${board.routeId}_${board.directionId}`;
}

export function boardIds(gladys, board) {
  return gladys.externalIds(DEVICE_TYPE, boardPlatformId(board));
}

/** Prefix of the external ids of every departure board device. */
export function devicePrefix(gladys) {
  return gladys.externalId(`${DEVICE_TYPE}:`);
}

/**
 * The board a created device follows, read back from its params.
 * @returns {{ stationId: string, routeId: string, directionId: string } | null}
 */
export function boardFromDevice(device) {
  const params = new Map((device?.params ?? []).map(({ name, value }) => [name, value]));
  const stationId = params.get(PARAM.STATION);
  const routeId = params.get(PARAM.ROUTE);
  const directionId = params.get(PARAM.DIRECTION);
  if (!stationId || !routeId || directionId === undefined) return null;
  return { stationId, routeId, directionId };
}

function durationFeature(name, externalId) {
  return {
    name,
    external_id: externalId,
    category: DEVICE_FEATURE_CATEGORIES.DURATION,
    type: DEVICE_FEATURE_TYPES.DURATION.INTEGER,
    unit: DEVICE_FEATURE_UNITS.MINUTES,
    min: 0,
    max: MAX_MINUTES,
    read_only: true,
    has_feedback: false,
    // A countdown changes every minute: its history is noise.
    keep_history: false,
  };
}

function textFeature(name, externalId) {
  return {
    name,
    external_id: externalId,
    category: DEVICE_FEATURE_CATEGORIES.TEXT,
    type: DEVICE_FEATURE_TYPES.TEXT.TEXT,
    min: 0,
    max: 0,
    read_only: true,
    has_feedback: false,
    keep_history: false,
  };
}

/**
 * Discovery payload of one board.
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
 * @param {import('../gtfs/static.js').Network} network
 * @param {{ stationId: string, routeId: string, directionId: string, headsigns?: string[] }} board
 */
export function buildBoardDevice(gladys, network, board) {
  const ids = boardIds(gladys, board);
  const station = network.stations.get(board.stationId);
  return {
    name: `${station?.name ?? board.stationId} · ${boardTitle(network, board)}`,
    external_id: ids.device,
    // The integration refreshes the boards on its own timer (one download of
    // the real-time feeds for all of them): Gladys must not poll.
    should_poll: false,
    params: [
      { name: PARAM.STATION, value: board.stationId },
      { name: PARAM.ROUTE, value: board.routeId },
      { name: PARAM.DIRECTION, value: board.directionId },
    ],
    features: [
      durationFeature('Next departure', ids.feature(FEATURE.NEXT_DEPARTURE)),
      durationFeature('Following departure', ids.feature(FEATURE.FOLLOWING_DEPARTURE)),
      textFeature('Destination', ids.feature(FEATURE.DESTINATION)),
      textFeature('Disruption', ids.feature(FEATURE.DISRUPTION)),
    ],
  };
}

/**
 * The boards to offer in the Discovery tab: every line and direction serving
 * the configured stations, restricted to the configured lines if any.
 *
 * @param {import('../gtfs/static.js').Network} network
 * @param {{ stops: string[], lines: string[] }} config
 */
export function discoverBoards(network, config) {
  const routeFilter = config.lines.length > 0 ? network.routeIdsMatching(config.lines) : null;
  const boards = new Map();
  for (const query of config.stops) {
    for (const station of network.findStations(query, 5)) {
      for (const board of network.boardsAtStation(station.id)) {
        if (routeFilter && !routeFilter.has(board.routeId)) continue;
        boards.set(boardPlatformId(board), board);
      }
    }
  }
  return [...boards.values()];
}

function minutesState(departure) {
  return departure ? Math.min(MAX_MINUTES, departure.minutes) : null;
}

/**
 * The feature states of a board, in the publishStates format.
 *
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
 * @param {object} board
 * @param {object[]} departures from AstuceService#departures
 * @param {object[]} alerts from AstuceService#alertsFor
 */
export function boardStates(gladys, board, departures, alerts) {
  const ids = boardIds(gladys, board);
  const states = [];
  const [next, following] = departures;
  // Without a departure, the countdowns keep their last value rather than
  // show a misleading 0; the destination says there is none.
  if (next) {
    states.push({
      device_feature_external_id: ids.feature(FEATURE.NEXT_DEPARTURE),
      state: minutesState(next),
    });
  }
  if (following) {
    states.push({
      device_feature_external_id: ids.feature(FEATURE.FOLLOWING_DEPARTURE),
      state: minutesState(following),
    });
  }
  states.push({
    device_feature_external_id: ids.feature(FEATURE.DESTINATION),
    text: next ? next.headsign || NOTHING : NOTHING,
  });
  states.push({
    device_feature_external_id: ids.feature(FEATURE.DISRUPTION),
    text:
      alerts.length > 0
        ? alerts
            .map((alert) => alertText(alert))
            .join(' • ')
            .slice(0, 255)
        : NOTHING,
  });
  return states;
}
