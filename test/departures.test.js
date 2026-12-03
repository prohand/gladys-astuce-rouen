import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGtfs } from '../src/gtfs/static.js';
import { decodeFeed } from '../src/gtfs/realtime.js';
import {
  alertText,
  alertsForBoard,
  buildRealtimeIndex,
  nextDepartures,
} from '../src/departures.js';
import { NOW, at, buildGtfsZip, encodeFeed } from './helpers/fixtures.js';

const network = parseGtfs(buildGtfsZip());
const METRO_SOUTH = { stationId: 'TCAR:ST:TARTS', routeId: 'TCAR:90', directionId: '0' };
const METRO_NORTH = { stationId: 'TCAR:ST:TARTS', routeId: 'TCAR:90', directionId: '1' };

const realtimeOf = (...feeds) =>
  buildRealtimeIndex(
    network,
    feeds.map((feed) => decodeFeed(encodeFeed(feed))),
  );

test('without real time, the timetable gives the departures', () => {
  const departures = nextDepartures(network, realtimeOf(), METRO_SOUTH, NOW, { limit: 2 });
  assert.deepEqual(
    departures.map(({ tripId, minutes, realtime, headsign }) => [
      tripId,
      minutes,
      realtime,
      headsign,
    ]),
    [
      ['M1', 5, false, 'Georges Braque GRAND QUEVILLY'],
      ['M2', 15, false, 'Georges Braque GRAND QUEVILLY'],
    ],
  );
});

test('real-time predictions replace the timetable of the same trip', () => {
  const realtime = realtimeOf({
    tripUpdates: [
      {
        tripId: 'M1',
        stops: [{ stopId: 'TCAR:TART1', time: at('08:08'), delay: 180 }],
      },
    ],
  });
  const departures = nextDepartures(network, realtime, METRO_SOUTH, NOW, { limit: 3 });
  assert.deepEqual(
    departures.map(({ tripId, minutes, realtime: live, delay }) => [tripId, minutes, live, delay]),
    [
      ['M1', 8, true, 180],
      ['M2', 15, false, null],
      ['M4', 16 * 60 + 30, false, null],
    ],
  );
});

test('a stop without update inherits the delay of the previous stop (GTFS-RT)', () => {
  // M2 leaves Boulingrin (sequence 1) at 08:13 instead of 08:10, without a
  // delay field: the feed says nothing of Théâtre des Arts (sequence 2).
  const realtime = realtimeOf({
    tripUpdates: [
      { tripId: 'M2', stops: [{ stopId: 'TCAR:BOUL1', stopSequence: 1, time: at('08:13') }] },
    ],
  });
  const [, second] = nextDepartures(network, realtime, METRO_SOUTH, NOW, { limit: 2 });
  assert.deepEqual(
    [second.tripId, second.time, second.realtime, second.delay],
    ['M2', at('08:18'), true, 180],
  );
});

test('a stop before the first update has no real-time information', () => {
  const realtime = realtimeOf({
    tripUpdates: [
      { tripId: 'M1', stops: [{ stopId: 'TCAR:BRAQ1', stopSequence: 3, time: at('08:25') }] },
    ],
  });
  const [first] = nextDepartures(network, realtime, METRO_SOUTH, NOW, { limit: 1 });
  assert.deepEqual([first.tripId, first.time, first.realtime], ['M1', at('08:05'), false]);
});

test('real-time data only concerns the passage of the trip of the day', () => {
  // Wednesday 08:20: today's M1 and M2 already left (real time); Thursday's
  // run on the timetable.
  const realtime = realtimeOf({
    tripUpdates: [
      { tripId: 'M1', stops: [{ stopId: 'TCAR:TART1', stopSequence: 2, time: at('08:06', -1) }] },
      { tripId: 'M2', stops: [{ stopId: 'TCAR:TART1', stopSequence: 2, time: at('08:16', -1) }] },
    ],
  });
  const departures = nextDepartures(network, realtime, METRO_SOUTH, at('08:20', -1), { limit: 3 });
  assert.deepEqual(
    departures.map((d) => [d.tripId, d.time, d.realtime]),
    [
      ['M4', at('00:30'), false],
      ['M1', at('08:05'), false],
      ['M2', at('08:15'), false],
    ],
  );
});

test('the direction and the line filter the real-time departures', () => {
  const realtime = realtimeOf({
    tripUpdates: [
      { tripId: 'M3', stops: [{ stopId: 'TCAR:TART2', time: at('08:16') }] },
      { tripId: 'T1A', stops: [{ stopId: 'TCAR:TART1', time: at('08:07') }] },
    ],
  });
  assert.deepEqual(
    nextDepartures(network, realtime, METRO_NORTH, NOW, { limit: 1 }).map((d) => [
      d.tripId,
      d.realtime,
    ]),
    [['M3', true]],
  );
  assert.equal(nextDepartures(network, realtime, METRO_SOUTH, NOW, { limit: 1 })[0].tripId, 'M1');
});

test('a trip added in real time, unknown to the timetable, still shows', () => {
  const realtime = realtimeOf({
    tripUpdates: [
      {
        tripId: 'EXTRA',
        routeId: 'TCAR:90',
        directionId: 0,
        stops: [{ stopId: 'TCAR:TART1', time: at('08:02') }],
      },
      // Another direction: filtered out.
      {
        tripId: 'EXTRA2',
        routeId: 'TCAR:90',
        directionId: 1,
        stops: [{ stopId: 'TCAR:TART1', time: at('08:01') }],
      },
    ],
  });
  const [first] = nextDepartures(network, realtime, METRO_SOUTH, NOW, { limit: 1 });
  assert.equal(first.tripId, 'EXTRA');
  // No headsign in the feed: the line name stands in.
  assert.equal(first.headsign, 'Boulingrin <> Georges Braque');
});

test('a departure due now counts 0 minutes; a skipped stop is not a departure', () => {
  const realtime = realtimeOf({
    tripUpdates: [
      { tripId: 'M1', stops: [{ stopId: 'TCAR:TART1', stopSequence: 2, time: NOW - 10 }] },
      {
        tripId: 'M2',
        stops: [{ stopId: 'TCAR:TART1', stopSequence: 2, time: at('08:15'), skipped: true }],
      },
    ],
  });
  const departures = nextDepartures(network, realtime, METRO_SOUTH, NOW, { limit: 2 });
  assert.deepEqual(
    departures.map((d) => [d.tripId, d.minutes]),
    [
      ['M1', 0],
      ['M4', 16 * 60 + 30],
    ],
  );
});

test('alertsForBoard keeps the active alerts of the line, the station or the network', () => {
  const { alerts } = decodeFeed(
    encodeFeed({
      alerts: [
        { id: 'line', header: 'Métro interrompu', routeIds: ['TCAR:90'] },
        { id: 'other-line', header: 'T1 dévié', routeIds: ['TCAR:91'] },
        { id: 'quay', header: 'Quai fermé', stopIds: ['TCAR:TART2'] },
        { id: 'network', header: 'Grève', agencyOnly: true },
        { id: 'past', header: 'Fini', routeIds: ['TCAR:90'], start: NOW - 7200, end: NOW - 3600 },
        { id: 'future', header: 'Bientôt', routeIds: ['TCAR:90'], start: NOW + 3600 },
      ],
    }),
  );
  assert.deepEqual(
    alertsForBoard(network, alerts, METRO_SOUTH, NOW).map((a) => a.id),
    ['line', 'quay', 'network'],
  );
});

test('alertText prefers the header and truncates', () => {
  assert.equal(
    alertText({ header: '  Métro\n interrompu ', description: 'x' }),
    'Métro interrompu',
  );
  assert.equal(alertText({ header: '', description: 'Grève' }), 'Grève');
  assert.equal(alertText({ header: 'abcdef', description: '' }, 4), 'abc…');
});
