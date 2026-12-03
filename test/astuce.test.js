import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ASTUCE_FEEDS, AstuceService } from '../src/astuce.js';
import { NOW_MS, at, buildGtfsZip, createFakeFetch, encodeFeed } from './helpers/fixtures.js';

const BOARD = { stationId: 'TCAR:ST:TARTS', routeId: 'TCAR:90', directionId: '0' };
const [TCAR, TAE, TNI] = ASTUCE_FEEDS.tripUpdates;

async function withDataDir(run) {
  const dir = await mkdtemp(join(tmpdir(), 'astuce-'));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function feeds(overrides = {}) {
  return {
    [ASTUCE_FEEDS.timetable]: buildGtfsZip(),
    [TCAR]: encodeFeed({
      tripUpdates: [
        { tripId: 'M1', stops: [{ stopId: 'TCAR:TART1', time: at('08:07'), delay: 120 }] },
      ],
    }),
    [TAE]: encodeFeed(),
    [TNI]: encodeFeed(),
    [ASTUCE_FEEDS.alerts]: encodeFeed({
      alerts: [{ id: 'A1', header: 'Métro ralenti', routeIds: ['TCAR:90'] }],
    }),
    ...overrides,
  };
}

test('the timetable is downloaded once, cached in the data directory and reused', async () => {
  await withDataDir(async (dataDir) => {
    const fetch = createFakeFetch(feeds());
    const service = new AstuceService({ fetch, dataDir, now: () => NOW_MS });
    const network = await service.ensureNetwork();
    assert.equal(network.routeCount, 2);
    await service.ensureNetwork();
    assert.equal(fetch.calls.filter((url) => url === ASTUCE_FEEDS.timetable).length, 1);
    assert.deepEqual(await readFile(service.cacheFile), buildGtfsZip());

    // A restart reads the cache: no download while it is less than a day old.
    const restartedFetch = createFakeFetch({});
    const restarted = new AstuceService({ fetch: restartedFetch, dataDir, now: () => NOW_MS });
    assert.equal((await restarted.ensureNetwork()).routeCount, 2);
    assert.deepEqual(restartedFetch.calls, []);
  });
});

test('a day-old cache is downloaded again, and kept when the download fails', async () => {
  await withDataDir(async (dataDir) => {
    const service = new AstuceService({ fetch: createFakeFetch({}), dataDir, now: () => NOW_MS });
    await writeFile(service.cacheFile, buildGtfsZip());
    const yesterday = new Date(NOW_MS - 25 * 3600 * 1000);
    await utimes(service.cacheFile, yesterday, yesterday);

    // The server is down: the old timetable is still served.
    const network = await service.ensureNetwork();
    assert.equal(network.routeCount, 2);
    assert.equal(service.fetch.calls.length, 1);
    // ...and not retried on every refresh.
    await service.ensureNetwork();
    assert.equal(service.fetch.calls.length, 1);
    // A forced update reports the failure to the user.
    await assert.rejects(service.ensureNetwork({ force: true }), /timetable unavailable: HTTP 404/);
  });
});

test('without cache nor server, ensureNetwork fails', async () => {
  await withDataDir(async (dataDir) => {
    const fetch = createFakeFetch({ [ASTUCE_FEEDS.timetable]: new Error('ECONNREFUSED') });
    const service = new AstuceService({ fetch, dataDir, now: () => NOW_MS });
    await assert.rejects(service.ensureNetwork(), /Astuce timetable unavailable: ECONNREFUSED/);
    assert.deepEqual(service.departures(BOARD), []);
    assert.deepEqual(service.alertsFor(BOARD), []);
  });
});

test('a corrupted cache is ignored and replaced', async () => {
  await withDataDir(async (dataDir) => {
    const service = new AstuceService({
      fetch: createFakeFetch(feeds()),
      dataDir,
      now: () => NOW_MS,
    });
    await writeFile(service.cacheFile, 'garbage');
    assert.equal((await service.ensureNetwork()).routeCount, 2);
    assert.deepEqual(await readFile(service.cacheFile), buildGtfsZip());
  });
});

test('refreshRealtime merges every operator feed and the alerts', async () => {
  await withDataDir(async (dataDir) => {
    let now = NOW_MS;
    const fetch = createFakeFetch(feeds());
    const service = new AstuceService({ fetch, dataDir, now: () => now });
    await service.ensureNetwork();
    assert.deepEqual(await service.refreshRealtime(), { ok: 4, failed: 0 });
    assert.equal(service.hasRealtime, true);
    assert.equal(service.alertsAvailable, true);

    const [next] = service.departures(BOARD);
    assert.deepEqual([next.tripId, next.minutes, next.realtime, next.delay], ['M1', 7, true, 120]);
    assert.deepEqual(
      service.alertsFor(BOARD).map((a) => a.id),
      ['A1'],
    );

    // Throttled: a second call within 25 s downloads nothing.
    const calls = fetch.calls.length;
    await service.refreshRealtime();
    assert.equal(fetch.calls.length, calls);
    now += 30 * 1000;
    await service.refreshRealtime();
    assert.equal(fetch.calls.length, calls + 4);
  });
});

test('a failing feed keeps its last data for a while, then falls back to the timetable', async () => {
  await withDataDir(async (dataDir) => {
    let now = NOW_MS;
    let up = true;
    const routes = feeds();
    const fetch = createFakeFetch({
      ...routes,
      [TCAR]: () => (up ? routes[TCAR] : 503),
      [ASTUCE_FEEDS.alerts]: () => (up ? routes[ASTUCE_FEEDS.alerts] : 503),
    });
    const service = new AstuceService({ fetch, dataDir, now: () => now });
    await service.ensureNetwork();
    await service.refreshRealtime();

    up = false;
    now += 60 * 1000;
    assert.deepEqual(await service.refreshRealtime(), { ok: 2, failed: 2 });
    assert.equal(service.departures(BOARD)[0].realtime, true);
    // The alerts are kept, but flagged as not refreshed.
    assert.equal(service.alertsFor(BOARD).length, 1);
    assert.equal(service.alertsAvailable, false);

    now += 11 * 60 * 1000;
    await service.refreshRealtime();
    assert.equal(service.hasRealtime, true); // TAE and TNI still answer
    const [next] = service.departures(BOARD);
    assert.equal(next.realtime, false);
    assert.equal(service.alertsFor(BOARD).length, 0);
  });
});

test('concurrent ensureNetwork calls share one download', async () => {
  await withDataDir(async (dataDir) => {
    const fetch = createFakeFetch(feeds());
    const service = new AstuceService({ fetch, dataDir, now: () => NOW_MS });
    await Promise.all([service.ensureNetwork(), service.ensureNetwork(), service.ensureNetwork()]);
    assert.equal(fetch.calls.length, 1);
  });
});
