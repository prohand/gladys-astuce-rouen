import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readZip } from '../src/gtfs/zip.js';
import { forEachCsvRow, parseCsvLine } from '../src/gtfs/csv.js';
import { decodeFeed } from '../src/gtfs/realtime.js';
import { normalizeName, parseGtfs } from '../src/gtfs/static.js';
import {
  formatClock,
  parseGtfsTime,
  serviceDate,
  serviceDayStart,
  serviceWeekday,
} from '../src/gtfs/time.js';
import { NOW, NOW_MS, at, buildGtfsZip, buildZip, encodeFeed } from './helpers/fixtures.js';

test('readZip inflates the entries of an archive', () => {
  const entries = readZip(buildZip({ 'a.txt': 'hello', 'b.txt': 'é'.repeat(1000) }));
  assert.deepEqual([...entries.keys()], ['a.txt', 'b.txt']);
  assert.equal(entries.get('a.txt').read().toString(), 'hello');
  assert.equal(entries.get('b.txt').read().toString(), 'é'.repeat(1000));
});

test('readZip refuses what is not a ZIP archive', () => {
  assert.throws(() => readZip(Buffer.from('not a zip at all, sorry')), /Not a ZIP archive/);
});

test('parseCsvLine handles quotes, commas and doubled quotes', () => {
  assert.deepEqual(parseCsvLine('a,b,,c'), ['a', 'b', '', 'c']);
  assert.deepEqual(parseCsvLine('"CHU, Nicolle","say ""hi""",x'), [
    'CHU, Nicolle',
    'say "hi"',
    'x',
  ]);
});

test('forEachCsvRow skips the BOM and CRLF line endings', () => {
  const rows = [];
  forEachCsvRow('﻿id,name\r\n1,"Théâtre"\r\n\r\n2,Boulingrin\r\n', (row) => rows.push(row));
  assert.deepEqual(rows, [
    { id: '1', name: 'Théâtre' },
    { id: '2', name: 'Boulingrin' },
  ]);
});

test('time helpers follow the Europe/Paris clock and GTFS service days', () => {
  assert.equal(parseGtfsTime('08:05:00'), 8 * 3600 + 300);
  assert.equal(parseGtfsTime('24:30:00'), 24 * 3600 + 1800);
  assert.equal(parseGtfsTime('nope'), null);
  assert.equal(serviceDate(NOW_MS), '20261203');
  assert.equal(serviceDate(NOW_MS, -1), '20261202');
  assert.equal(serviceDate(NOW_MS, 29), '20270101');
  // Winter: UTC+1, midnight in Rouen is 23:00 UTC the day before.
  assert.equal(serviceDayStart('20261203'), Date.UTC(2026, 11, 2, 23) / 1000);
  // Summer: UTC+2.
  assert.equal(serviceDayStart('20260701'), Date.UTC(2026, 5, 30, 22) / 1000);
  // DST day (29 March 2026): the reference is noon (UTC+2) minus 12 h, as the
  // GTFS specification says, i.e. 22:00 UTC the day before.
  assert.equal(serviceDayStart('20260329'), Date.UTC(2026, 2, 28, 22) / 1000);
  assert.equal(serviceWeekday('20261203'), 3); // a Thursday
  assert.equal(formatClock(at('08:05')), '08:05');
});

test('decodeFeed reads trip updates, delays and unknown fields', () => {
  const feed = decodeFeed(
    encodeFeed({
      tripUpdates: [
        {
          tripId: 'M1',
          routeId: 'TCAR:90',
          directionId: 0,
          stops: [
            { stopId: 'TCAR:TART1', time: at('08:07'), delay: 120 },
            { stopId: 'TCAR:BRAQ1', time: at('08:21'), delay: -30, arrivalOnly: true },
            { stopId: 'TCAR:X', skipped: true },
          ],
        },
      ],
    }),
  );
  assert.equal(feed.timestamp, NOW);
  assert.equal(feed.tripUpdates.length, 1);
  const [update] = feed.tripUpdates;
  assert.deepEqual(update.trip, {
    tripId: 'M1',
    routeId: 'TCAR:90',
    directionId: 0,
    startDate: null,
  });
  assert.deepEqual(update.stopTimeUpdates[0].departure, { delay: 120, time: at('08:07') });
  // Negative int32 delays are encoded on 10 bytes.
  assert.deepEqual(update.stopTimeUpdates[1].arrival, { delay: -30, time: at('08:21') });
  assert.equal(update.stopTimeUpdates[2].skipped, true);
});

test('decodeFeed reads service alerts and their scope', () => {
  const feed = decodeFeed(
    encodeFeed({
      alerts: [
        { id: 'A1', header: 'Métro interrompu', routeIds: ['TCAR:90'], start: NOW - 60 },
        { id: 'A2', description: 'Grève', agencyOnly: true },
        { id: 'A3', header: 'Arrêt déplacé', stopIds: ['TCAR:TART2'] },
      ],
    }),
  );
  const [a1, a2, a3] = feed.alerts;
  assert.equal(a1.header, 'Métro interrompu');
  assert.deepEqual(a1.routeIds, ['TCAR:90']);
  assert.deepEqual(a1.activePeriods, [{ start: NOW - 60, end: null }]);
  assert.equal(a1.networkWide, false);
  assert.equal(a2.description, 'Grève');
  assert.equal(a2.networkWide, true);
  assert.deepEqual(a3.stopIds, ['TCAR:TART2']);
});

test('decodeFeed rejects a truncated payload', () => {
  const bytes = encodeFeed({
    tripUpdates: [{ tripId: 'M1', stops: [{ stopId: 'X', time: NOW }] }],
  });
  assert.throws(() => decodeFeed(bytes.subarray(0, bytes.length - 3)), /Truncated/);
});

test('normalizeName ignores accents, case and punctuation', () => {
  assert.equal(normalizeName('Théâtre des Arts'), 'theatre des arts');
  assert.equal(normalizeName("  Mont-Saint-Aignan  l'Église "), 'mont saint aignan l eglise');
});

const network = parseGtfs(buildGtfsZip());

test('parseGtfs indexes lines, stations and quays', () => {
  assert.equal(network.feedVersion, '25827');
  assert.equal(network.routeCount, 2);
  assert.equal(network.routes.get('TCAR:90').shortName, 'Métro');
  assert.equal(network.routes.get('TCAR:90').color, '123E8B');
  assert.deepEqual(network.stations.get('TCAR:ST:TARTS').quays, ['TCAR:TART1', 'TCAR:TART2']);
  assert.equal(network.stationOfQuay('TCAR:TART2'), 'TCAR:ST:TARTS');
  // A stop point without a parent station is its own station.
  assert.equal(network.stationOfQuay('TCAR:CHU1'), 'TCAR:CHU1');
  assert.equal(network.stations.get('TCAR:CHU1').name, 'CHU, Charles Nicolle');
  assert.equal(network.trip('M3').directionId, '1');
});

test('findStations matches names loosely, exact names and stop codes first', () => {
  assert.deepEqual(
    network.findStations('theatre des arts').map((s) => s.id),
    ['TCAR:ST:TARTS'],
  );
  assert.deepEqual(
    network.findStations('TARTS').map((s) => s.id),
    ['TCAR:ST:TARTS'],
  );
  assert.deepEqual(
    network.findStations('braq').map((s) => s.name),
    ['Georges Braque'],
  );
  assert.deepEqual(network.findStations('   '), []);
  assert.deepEqual(network.findStations('nowhere'), []);
});

test('boardsAtStation lists each line and direction with its destinations', () => {
  const boards = network.boardsAtStation('TCAR:ST:TARTS');
  assert.deepEqual(
    boards.map((b) => [b.routeId, b.directionId, b.headsigns]),
    [
      ['TCAR:90', '0', ['Georges Braque GRAND QUEVILLY', 'Technopôle SAINT-ETIENNE-DU-ROUVRAY']],
      ['TCAR:90', '1', ['Boulingrin ROUEN']],
      ['TCAR:91', '0', ['CHU Charles Nicolle ROUEN']],
    ],
  );
  // The last stop of a trip (no pickup) is not a departure.
  assert.deepEqual(
    network.boardsAtStation('TCAR:ST:BRAQ').map((b) => b.directionId),
    ['1'],
  );
});

test('routeIdsMatching finds lines by their short name', () => {
  assert.deepEqual([...network.routeIdsMatching(['metro', 'T1', 'X'])], ['TCAR:90', 'TCAR:91']);
});

test('scheduledDepartures applies the calendar and the after-midnight times', () => {
  const board = { stationId: 'TCAR:ST:TARTS', routeId: 'TCAR:90', directionId: '0' };
  const departures = network.scheduledDepartures(board, NOW, { limit: 10 });
  assert.deepEqual(
    departures.map((d) => [d.tripId, d.time]),
    [
      ['M1', at('08:05')],
      ['M2', at('08:15')],
      // 24:30 of Thursday is Friday 00:30.
      ['M4', at('00:30', 1)],
      // No service on Friday 4 December: next is Monday 7 December.
    ],
  );
  const monday = network.scheduledDepartures(board, at('07:00', 4), { limit: 2 });
  assert.deepEqual(
    monday.map((d) => d.time),
    [at('08:05', 4), at('08:15', 4)],
  );
  // The added service date (calendar_dates only).
  const christmas = network.scheduledDepartures(board, at('08:30', 22), { limit: 5 });
  assert.ok(christmas.some((d) => d.tripId === 'M5' && d.time === at('09:00', 22)));
});

test('parseGtfs refuses an archive without the core files', () => {
  assert.throws(() => parseGtfs(buildZip({ 'agency.txt': 'x\n' })), /routes\.txt is missing/);
});
