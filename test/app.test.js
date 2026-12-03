// -----------------------------------------------------------------------------
// End-to-end tests: the real handlers (src/app.js) against the SDK's fake
// Gladys, with the Astuce feeds served by a fake HTTP client.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_UNITS,
  validateWidgetContent,
} from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { ASTUCE_FEEDS, AstuceService } from '../src/astuce.js';
import { createApp } from '../src/app.js';
import { NOTHING } from '../src/devices/departureBoard.js';
import { NOW_MS, at, buildGtfsZip, createFakeFetch, encodeFeed } from './helpers/fixtures.js';

const [TCAR, TAE, TNI] = ASTUCE_FEEDS.tripUpdates;

/**
 * Start the integration against a fake Gladys. `feeds` can be changed by the
 * test between two refreshes.
 */
async function start(t, { config = { stops: 'Théâtre des Arts' }, devices = [] } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'astuce-app-'));
  const feeds = {
    [ASTUCE_FEEDS.timetable]: buildGtfsZip(),
    [TCAR]: encodeFeed({
      tripUpdates: [
        { tripId: 'M1', stops: [{ stopId: 'TCAR:TART1', time: at('08:07'), delay: 120 }] },
      ],
    }),
    [TAE]: encodeFeed(),
    [TNI]: encodeFeed(),
    [ASTUCE_FEEDS.alerts]: encodeFeed(),
  };
  const clock = { now: NOW_MS };
  const fetch = createFakeFetch(feeds);
  const service = new AstuceService({ fetch, dataDir, now: () => clock.now });
  const gladys = createFakeGladys({ config, devices });
  const app = createApp(gladys, service);
  t.after(async () => {
    app.stop();
    await gladys.disconnect();
    await rm(dataDir, { recursive: true, force: true });
  });
  await gladys.connect();
  return { gladys, app, service, feeds, clock, fetch };
}

/** Simulate the user clicking "Add" on discovered devices. */
async function create(gladys, predicate = () => true) {
  const created = [];
  for (const device of gladys.fake.discoveredDevices.filter(predicate)) {
    await gladys.fake.deviceCreated(device);
    created.push(device);
  }
  return created;
}

const metroSouth = (device) =>
  device.name === 'Théâtre des Arts · Métro → Georges Braque / Technopôle';

test('the configured station offers one board per line and direction', async (t) => {
  const { gladys } = await start(t);
  const devices = gladys.fake.discoveredDevices;
  assert.deepEqual(
    devices.map((d) => d.name),
    [
      'Théâtre des Arts · Métro → Georges Braque / Technopôle',
      'Théâtre des Arts · Métro → Boulingrin',
      'Théâtre des Arts · T1 → CHU Charles Nicolle',
    ],
  );
  // External ids are built from the GTFS ids, never from names.
  assert.equal(
    devices[0].external_id,
    gladys.externalIds('departures', 'TCAR:ST:TARTS_TCAR:90_0').device,
  );
  assert.deepEqual(devices[0].params, [
    { name: 'station_id', value: 'TCAR:ST:TARTS' },
    { name: 'route_id', value: 'TCAR:90' },
    { name: 'direction_id', value: '0' },
  ]);
  // The integration refreshes on its own timer.
  assert.equal(devices[0].should_poll, false);
  assert.equal(gladys.fake.connectionStatus.connected, true);
});

test('every feature carries the columns Gladys needs to create it', async (t) => {
  const { gladys } = await start(t);
  for (const device of gladys.fake.discoveredDevices) {
    for (const feature of device.features) {
      const where = `${device.name} / ${feature.name}`;
      assert.ok(typeof feature.name === 'string' && feature.name.length > 0, `${where}: name`);
      assert.ok(Number.isFinite(feature.min), `${where}: min`);
      assert.ok(Number.isFinite(feature.max), `${where}: max`);
      assert.ok(feature.min <= feature.max, `${where}: min <= max`);
      assert.equal(typeof feature.read_only, 'boolean', `${where}: read_only`);
      assert.equal(typeof feature.has_feedback, 'boolean', `${where}: has_feedback`);
    }
  }
  const [device] = gladys.fake.discoveredDevices;
  const next = device.features.find((f) => f.external_id.endsWith(':next_departure'));
  assert.equal(next.category, DEVICE_FEATURE_CATEGORIES.DURATION);
  assert.equal(next.unit, DEVICE_FEATURE_UNITS.MINUTES);
});

test('the lines setting filters the discovered boards', async (t) => {
  const { gladys } = await start(t, { config: { stops: 'theatre des arts; braque', lines: 'T1' } });
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((d) => d.name),
    ['Théâtre des Arts · T1 → CHU Charles Nicolle'],
  );
});

test('a created board gets its states right away', async (t) => {
  const { gladys } = await start(t);
  const [device] = await create(gladys, metroSouth);
  const state = (key) => gladys.fake.lastState(`${device.external_id}:${key}`);
  assert.equal(state('next_departure'), 7); // real time, 2 min late
  assert.equal(state('following_departure'), 15); // timetable
  assert.equal(state('destination'), 'Georges Braque GRAND QUEVILLY');
  assert.equal(state('disruption'), NOTHING);
});

test('the refresh publishes only the changed states', async (t) => {
  const { gladys, app, clock } = await start(t);
  const [device] = await create(gladys, metroSouth);
  // 08:00:10: the 08:07 departure is now 6 minutes away (rounded down).
  clock.now += 10 * 1000;
  await app.refresh({ force: true });
  assert.equal(gladys.fake.lastState(`${device.external_id}:next_departure`), 6);
  const count = gladys.fake.states.length;
  clock.now += 20 * 1000;
  await app.refresh({ force: true });
  assert.equal(gladys.fake.states.length, count, 'nothing changed in 20 s');
  clock.now += 60 * 1000;
  await app.refresh({ force: true });
  assert.equal(gladys.fake.lastState(`${device.external_id}:next_departure`), 5);
});

test('disruptions fire a scene event when they start and when they end', async (t) => {
  const { gladys, app, feeds, clock } = await start(t);
  const [device] = await create(gladys, metroSouth);
  assert.deepEqual(gladys.fake.sceneEvents, []);

  feeds[ASTUCE_FEEDS.alerts] = encodeFeed({
    alerts: [{ id: 'A1', header: 'Métro interrompu', routeIds: ['TCAR:90'] }],
  });
  clock.now += 30 * 1000;
  await app.refresh({ force: true });
  assert.deepEqual(gladys.fake.sceneEvents, [
    {
      key: 'disruption_started',
      data: {
        device: device.external_id,
        line: 'Métro',
        station: 'Théâtre des Arts',
        direction: 'Métro → Georges Braque / Technopôle',
        message: 'Métro interrompu',
      },
    },
  ]);
  assert.equal(gladys.fake.lastState(`${device.external_id}:disruption`), 'Métro interrompu');

  // Unchanged: no new event.
  clock.now += 30 * 1000;
  await app.refresh({ force: true });
  assert.equal(gladys.fake.sceneEvents.length, 1);

  // The alerts feed is down: "no alert" is unknown, not an end.
  feeds[ASTUCE_FEEDS.alerts] = 503;
  clock.now += 30 * 1000;
  await app.refresh({ force: true });
  assert.equal(gladys.fake.sceneEvents.length, 1);

  feeds[ASTUCE_FEEDS.alerts] = encodeFeed();
  clock.now += 30 * 1000;
  await app.refresh({ force: true });
  assert.equal(gladys.fake.sceneEvents[1].key, 'disruption_ended');
  assert.equal(gladys.fake.lastState(`${device.external_id}:disruption`), NOTHING);
});

test('alerts already running at startup fire nothing', async (t) => {
  const { gladys, app, feeds, clock } = await start(t);
  feeds[ASTUCE_FEEDS.alerts] = encodeFeed({
    alerts: [{ id: 'A1', header: 'Grève', agencyOnly: true }],
  });
  clock.now += 30 * 1000;
  await create(gladys, metroSouth);
  clock.now += 30 * 1000;
  await app.refresh({ force: true });
  assert.deepEqual(gladys.fake.sceneEvents, []);
});

test('a late vehicle fires departure_delayed once', async (t) => {
  const { gladys, app, feeds, clock } = await start(t, {
    config: { stops: 'Théâtre des Arts', delay_threshold: 3 },
  });
  const [device] = await create(gladys, metroSouth);
  assert.deepEqual(gladys.fake.sceneEvents, [], '2 min late is under the 3 min threshold');

  feeds[TCAR] = encodeFeed({
    tripUpdates: [
      { tripId: 'M1', stops: [{ stopId: 'TCAR:TART1', time: at('08:09'), delay: 240 }] },
    ],
  });
  clock.now += 30 * 1000;
  await app.refresh({ force: true });
  clock.now += 30 * 1000;
  await app.refresh({ force: true });
  assert.deepEqual(gladys.fake.sceneEvents, [
    {
      key: 'departure_delayed',
      data: {
        device: device.external_id,
        line: 'Métro',
        station: 'Théâtre des Arts',
        direction: 'Métro → Georges Braque / Technopôle',
        destination: 'Georges Braque GRAND QUEVILLY',
        delay_minutes: 4,
        minutes: 8,
        departure_time: '08:09',
      },
    },
  ]);
});

test('scene action get_next_departures returns the outputs and a summary', async (t) => {
  const { gladys } = await start(t);
  const [device] = await create(gladys, metroSouth);
  const ack = await gladys.fake.sceneAction('get_next_departures', {
    device: device.external_id,
    language: 'en',
  });
  assert.equal(ack.success, true);
  assert.deepEqual(ack.data.outputs, {
    minutes: 7,
    departure_time: '08:07',
    destination: 'Georges Braque GRAND QUEVILLY',
    realtime: true,
    following_minutes: 15,
    disruption: '',
    summary: 'Métro → Georges Braque / Technopôle: in 7 min (08:07), then 15 min.',
  });
  const french = await gladys.fake.sceneAction('get_next_departures', {
    device: device.external_id,
  });
  assert.equal(
    french.data.outputs.summary,
    'Métro → Georges Braque / Technopôle : dans 7 min (08:07), puis 15 min.',
  );
  const unknown = await gladys.fake.sceneAction('get_next_departures', { device: 'ext:nope' });
  assert.equal(unknown.success, false);
});

test('scene action refresh_departures updates every board', async (t) => {
  const { gladys } = await start(t);
  await create(gladys);
  const ack = await gladys.fake.sceneAction('refresh_departures', {});
  assert.deepEqual(ack, { success: true, data: { outputs: { updated_devices: 3 } } });
});

test('the departures widget lists every board and validates', async (t) => {
  const { gladys, feeds, app, clock } = await start(t);
  const empty = await gladys.fake.widgetGet('departures', {
    settings: {},
    language: 'en',
    units: 'metric',
  });
  assert.deepEqual(validateWidgetContent(empty.data.content), []);
  assert.equal(empty.data.content.components[1].variant, 'body');

  await create(gladys);
  feeds[ASTUCE_FEEDS.alerts] = encodeFeed({
    alerts: [
      {
        id: 'A1',
        header: 'Métro interrompu entre Boulingrin et Saint-Sever',
        routeIds: ['TCAR:90'],
      },
    ],
  });
  clock.now += 30 * 1000;
  await app.refresh({ force: true });
  const { data } = await gladys.fake.widgetGet('departures', {
    settings: {},
    language: 'fr',
    units: 'metric',
  });
  assert.deepEqual(validateWidgetContent(data.content), []);
  const list = data.content.components.find((c) => c.type === 'card-list');
  assert.equal(list.items.length, 3);
  assert.equal(list.items[0].title, 'Métro → Georges Braque / Technopôle');
  assert.equal(list.items[0].badge.text.fr, '6 min');
  assert.equal(list.items[0].badge.color, 'warning');
  const status = data.content.components.find((c) => c.type === 'status');
  assert.equal(status.items.length, 2);
});

test('the departures widget shows one board with live tiles', async (t) => {
  const { gladys } = await start(t);
  const [device] = await create(gladys, metroSouth);
  const { data } = await gladys.fake.widgetGet('departures', {
    settings: { device: device.external_id },
    language: 'en',
    units: 'metric',
  });
  assert.deepEqual(validateWidgetContent(data.content), []);
  const tiles = data.content.components.filter((c) => c.type === 'value');
  const featureIds = new Set(device.features.map((f) => f.external_id));
  assert.equal(tiles.length, 2);
  for (const tile of tiles) assert.ok(featureIds.has(tile.device_feature));
  const list = data.content.components.find((c) => c.type === 'card-list');
  assert.equal(list.items[0].subtitle.en, '08:07 · real time (+2 min)');
  assert.equal(list.items[1].subtitle.fr, '08:15 · théorique');

  const gone = await gladys.fake.widgetGet('departures', {
    settings: { device: 'ext:test-integration:departures:gone' },
    language: 'en',
    units: 'metric',
  });
  assert.deepEqual(validateWidgetContent(gone.data.content), []);
});

test('the widget refresh button answers a toast; an unknown action fails', async (t) => {
  const { gladys } = await start(t);
  const ok = await gladys.fake.widgetAction('departures', 'refresh', {}, { settings: {} });
  assert.equal(ok.success, true);
  assert.ok(ok.data.message.en.length <= 200);
  const ko = await gladys.fake.widgetAction('departures', 'nope', {}, { settings: {} });
  assert.equal(ko.success, false);
});

test('the search_stop action lists the stations and their lines', async (t) => {
  const { gladys } = await start(t);
  const ack = await gladys.fake.action('search_stop', { query: 'theatre' });
  assert.equal(ack.success, true);
  assert.equal(ack.data.message.fr, 'Arrêts trouvés : Théâtre des Arts (Métro, T1)');
  const none = await gladys.fake.action('search_stop', { query: 'zzz' });
  assert.match(none.data.message.en, /No station matches "zzz"/);
});

test('the update_timetable action downloads the timetable again', async (t) => {
  const { gladys, fetch } = await start(t);
  const before = fetch.calls.filter((url) => url === ASTUCE_FEEDS.timetable).length;
  const ack = await gladys.fake.action('update_timetable', {});
  assert.equal(ack.success, true);
  assert.equal(ack.data.message.en, 'Timetable 25827: 2 lines, 4 stations, 3 boards to discover.');
  assert.equal(fetch.calls.filter((url) => url === ASTUCE_FEEDS.timetable).length, before + 1);
});

test('a configuration update offers the boards of the new stations', async (t) => {
  const { gladys } = await start(t);
  await gladys.fake.configUpdated({ stops: 'Boulingrin' });
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((d) => d.name),
    ['Boulingrin · Métro → Georges Braque / Technopôle'],
  );
  assert.ok(gladys.fake.widgetRefreshes.includes('departures'));
});

test('a created board keeps working when its station leaves the configuration', async (t) => {
  const { gladys, app } = await start(t);
  const [device] = await create(gladys, metroSouth);
  await gladys.fake.configUpdated({ stops: 'Boulingrin' });
  const { devices } = await app.refresh({ force: true });
  assert.equal(devices, 1);
  assert.equal(gladys.fake.lastState(`${device.external_id}:next_departure`), 7);
});

test('without the timetable, the connection status says so', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'astuce-app-'));
  const service = new AstuceService({ fetch: createFakeFetch({}), dataDir, now: () => NOW_MS });
  const gladys = createFakeGladys({ config: { stops: 'Boulingrin' } });
  const app = createApp(gladys, service);
  t.after(async () => {
    app.stop();
    await gladys.disconnect();
    await rm(dataDir, { recursive: true, force: true });
  });
  await gladys.connect();
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.en, /timetable cannot be downloaded/);
});

test('without real time, the boards fall back to the timetable and the status warns', async (t) => {
  const { gladys, feeds, app, clock } = await start(t);
  const [device] = await create(gladys, metroSouth);
  feeds[TCAR] = 503;
  feeds[TAE] = 503;
  feeds[TNI] = 503;
  clock.now += 11 * 60 * 1000;
  await app.refresh({ force: true });
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.fr, /Temps réel indisponible/);
  assert.equal(gladys.fake.lastState(`${device.external_id}:next_departure`), 4); // M2 at 08:15
});

test('deleting a device forgets its trigger state and refreshes the widget', async (t) => {
  const { gladys } = await start(t);
  const [device] = await create(gladys, metroSouth);
  await gladys.fake.deviceDeleted(device);
  assert.ok(gladys.fake.widgetRefreshes.length > 0);
});
