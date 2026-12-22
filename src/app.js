// -----------------------------------------------------------------------------
// The integration: SDK handlers, refresh loop, scene triggers.
//
// `createApp(gladys, service)` registers every handler on the SDK client
// (before `connect()`), so the tests run the very same code against the SDK's
// fake Gladys. index.js only builds the real client and the service.
//
// Refresh cycle (every `refresh_interval` seconds while connected):
//   1. keep the timetable fresh (downloaded again once a day);
//   2. fetch the real-time feeds (one download for all the boards);
//   3. publish the changed states of every created board device;
//   4. fire the scene triggers (disruptions, delays).
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './config.js';
import {
  boardFromDevice,
  boardIds,
  boardStates,
  boardTitle,
  buildBoardDevice,
  devicePrefix,
  discoverBoards,
} from './devices/departureBoard.js';
import { formatClock } from './gtfs/time.js';
import { createTriggerTracker } from './triggers.js';
import { MANIFEST_ACTIONS } from './actions.js';
import { SCENE_ACTIONS } from './scenes.js';
import { WIDGETS, refreshWidgets } from './widgets.js';

const logger = createLogger({ name: 'app' });

// Re-send an unchanged state every 30 minutes, so it stays recently dated.
const STATE_HEARTBEAT_MS = 30 * 60 * 1000;

const STATUS_MESSAGES = {
  timetable: {
    en: 'The Astuce timetable cannot be downloaded, check the integration logs.',
    fr: "Les horaires Astuce ne peuvent pas être téléchargés, consultez les logs de l'intégration.",
    de: 'Der Astuce-Fahrplan kann nicht heruntergeladen werden, prüfen Sie die Logs der Integration.',
    es: 'No se pueden descargar los horarios de Astuce, consulte los registros de la integración.',
  },
  realtime: {
    en: 'Real-time data unavailable: the scheduled times are shown.',
    fr: 'Temps réel indisponible : les horaires théoriques sont affichés.',
    de: 'Echtzeitdaten nicht verfügbar: Es werden die Fahrplanzeiten angezeigt.',
    es: 'Tiempo real no disponible: se muestran los horarios teóricos.',
  },
};

/**
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
 * @param {import('./astuce.js').AstuceService} service
 */
export function createApp(gladys, service) {
  let config = normalizeConfig();
  let discovered = new Map();
  let timer = null;
  let refreshing = null;
  let lastStatus = null;
  const triggers = createTriggerTracker();

  // --- Shared context, handed to the actions, scenes and widgets ------------
  const ctx = {
    gladys,
    service,
    get config() {
      return config;
    },

    /** The board followed by a device (created or only discovered). */
    boardOf(externalId) {
      const device = gladys.devices.find((d) => d.external_id === externalId);
      return boardFromDevice(device) ?? discovered.get(externalId) ?? null;
    },

    /** The created board devices, with their board. */
    boardDevices() {
      const prefix = devicePrefix(gladys);
      return gladys.devices
        .filter((device) => device.external_id?.startsWith(prefix))
        .map((device) => ({ device, board: ctx.boardOf(device.external_id) }))
        .filter(({ board }) => board !== null);
    },

    /** Everything a screen shows about a board, computed now. */
    describe(board, { limit = 6 } = {}) {
      const network = service.network;
      const station = network?.stations.get(board.stationId);
      const headsigns = network
        ?.boardsAtStation(board.stationId)
        .find((b) => b.routeId === board.routeId && b.directionId === board.directionId)?.headsigns;
      return {
        station: station?.name ?? board.stationId,
        line: network?.routes.get(board.routeId)?.shortName ?? board.routeId,
        title: network ? boardTitle(network, { ...board, headsigns }) : board.routeId,
        departures: service
          .departures(board, { limit })
          .map((departure) => ({ ...departure, clock: formatClock(departure.time) })),
        alerts: service.alertsFor(board),
      };
    },

    refresh: (options) => refresh(options),
    publishDiscovered: () => publishDiscovered(),
  };

  async function reportStatus() {
    let status;
    if (!service.network) status = { connected: false, message: STATUS_MESSAGES.timetable };
    else if (!service.hasRealtime) status = { connected: false, message: STATUS_MESSAGES.realtime };
    else status = { connected: true };
    const key = JSON.stringify(status);
    if (key === lastStatus) return;
    lastStatus = key;
    await gladys.setConnectionStatus(status.connected, status.message);
  }

  async function publishDiscovered() {
    const network = await service.ensureNetwork();
    const boards = discoverBoards(network, config);
    discovered = new Map(boards.map((board) => [boardIds(gladys, board).device, board]));
    logger.info(`Publishing ${boards.length} departure boards for ${config.stops.length} stations`);
    await gladys.publishDiscoveredDevices(
      boards.map((board) => buildBoardDevice(gladys, network, board)),
    );
    return boards.length;
  }

  async function doRefresh({ force = false } = {}) {
    try {
      await service.ensureNetwork();
    } catch (err) {
      logger.error('Timetable unavailable', err.message);
      await reportStatus();
      throw err;
    }
    await service.refreshRealtime({ force });
    const states = [];
    const events = [];
    const boards = ctx.boardDevices();
    for (const { device, board } of boards) {
      const { station, line, title, departures, alerts } = ctx.describe(board);
      states.push(...boardStates(gladys, board, departures, alerts));
      events.push(
        ...triggers.update({
          deviceId: device.external_id,
          context: { line, station, direction: title },
          departures,
          alerts,
          alertsAvailable: service.alertsAvailable,
          delayThresholdMinutes: config.delay_threshold,
        }),
      );
    }
    if (states.length > 0) {
      await gladys.publishChangedStates(states, { heartbeat: STATE_HEARTBEAT_MS });
    }
    for (const { key, data } of events) {
      try {
        await gladys.publishSceneEvent(key, data);
      } catch (err) {
        logger.warn(`Scene event ${key} refused: ${err.message}`);
      }
    }
    await reportStatus();
    return { devices: boards.length, events: events.length };
  }

  // One refresh at a time: the timer, a new device and a scene can overlap.
  function refresh(options) {
    if (!refreshing) {
      refreshing = doRefresh(options).finally(() => {
        refreshing = null;
      });
    }
    return refreshing;
  }

  function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  function startTimer() {
    stopTimer();
    timer = setInterval(() => {
      refresh().catch((err) => logger.error('Refresh failed', err.message));
    }, config.refresh_interval * 1000);
  }

  // --- Discovery -------------------------------------------------------------
  gladys.onScanRequest(async () => {
    await publishDiscovered();
  });

  // --- Device lifecycle --------------------------------------------------------
  // A new device has no state yet (the SDK forgot its values): fill it now.
  gladys.onDeviceCreated(async () => {
    await refresh().catch((err) => logger.error('Refresh failed', err.message));
    refreshWidgets(gladys);
  });
  gladys.onDeviceDeleted(async (device) => {
    triggers.forget(device.external_id);
    refreshWidgets(gladys);
  });

  // --- Manifest actions, scene actions, widgets ------------------------------
  for (const [key, handler] of Object.entries(MANIFEST_ACTIONS)) {
    gladys.onAction(key, (fields) => handler(ctx, fields));
  }
  for (const [key, handler] of Object.entries(SCENE_ACTIONS)) {
    gladys.onSceneAction(key, (fields) => handler(ctx, fields));
  }
  for (const [key, widget] of Object.entries(WIDGETS)) {
    gladys.onWidgetGet(key, (request) => widget.get(ctx, request));
    gladys.onWidgetAction(key, (actionKey, params, extra) =>
      widget.action(ctx, { actionKey, params, ...extra }),
    );
  }

  // --- Configuration -----------------------------------------------------------
  gladys.onConfigUpdated(async (newConfig) => {
    config = normalizeConfig(newConfig);
    if (gladys.connected) startTimer();
    await publishDiscovered().catch((err) => logger.error('Discovery failed', err.message));
    await refresh().catch((err) => logger.error('Refresh failed', err.message));
    refreshWidgets(gladys);
  });

  // --- Connection lifecycle ----------------------------------------------------
  // Nobody awaits this listener: an error escaping it would stop the container.
  // When Gladys refuses the read, the SDK still holds the configuration it read
  // just before emitting 'connected'.
  const onConnected = async () => {
    config = normalizeConfig(await gladys.getConfig().catch(() => gladys.config));
    // The status shown before the reconnection may be stale.
    lastStatus = null;
    try {
      await publishDiscovered();
      await refresh();
    } catch (err) {
      logger.error('Initialization failed', err.message);
      await reportStatus().catch(() => {});
    }
    startTimer();
    refreshWidgets(gladys);
  };
  gladys.on('connected', () =>
    onConnected().catch((err) => logger.error(`Start failed: ${err.message}`)),
  );

  gladys.on('disconnected', () => {
    stopTimer();
  });

  return { ctx, refresh, publishDiscovered, stop: stopTimer };
}
