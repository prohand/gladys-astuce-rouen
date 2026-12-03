// -----------------------------------------------------------------------------
// Astuce open data client (Métropole Rouen Normandie, cloud).
//
// The network publishes, under the Etalab Open Licence 2.0, without account
// nor API key:
//   - the GTFS timetable of the whole Astuce network (one ZIP, ~5 MB);
//   - one GTFS-RT trip-updates feed per operator (TCAR: Métro, TEOR and the
//     Rouen buses; TAE: the Elbeuf area; TNI: the Caudebec lines);
//   - one GTFS-RT service-alerts feed (traffic disruptions).
//
// The timetable is cached under /data (the only writable volume) and
// downloaded again once a day; the real-time feeds are fetched at most every
// REALTIME_MIN_INTERVAL_MS, whatever the number of devices.
// -----------------------------------------------------------------------------

import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createLogger } from '@gladysassistant/integration-sdk';
import { parseGtfs } from './gtfs/static.js';
import { decodeFeed } from './gtfs/realtime.js';
import { alertsForBoard, buildRealtimeIndex, nextDepartures } from './departures.js';

const logger = createLogger({ name: 'astuce' });

const CITYWAY = 'https://api.mrn.cityway.fr/dataflow';

export const ASTUCE_FEEDS = {
  timetable: `${CITYWAY}/offre-tc/download?provider=ASTUCE&dataFormat=gtfs&dataProfil=ASTUCE`,
  tripUpdates: ['TCAR', 'TAE', 'TNI'].map(
    (provider) => `${CITYWAY}/horaire-tc-tr/download?provider=${provider}&dataFormat=gtfs-rt`,
  ),
  alerts: `${CITYWAY}/info-transport/download?provider=ASTUCE&dataFormat=gtfs-rt`,
};

export const OPEN_DATA_PAGE =
  'https://transport.data.gouv.fr/datasets/donnees-statiques-et-temps-reel-du-reseau-astuce-metropole-rouen-normandie';

const TIMETABLE_CACHE_FILE = 'astuce-gtfs.zip';
const TIMETABLE_MAX_AGE_MS = 24 * 3600 * 1000;
// After a failed timetable download, wait before trying again.
const TIMETABLE_RETRY_MS = 15 * 60 * 1000;
const REALTIME_MIN_INTERVAL_MS = 25 * 1000;
// A real-time feed not refreshed for this long is dropped: its predictions
// would be wrong, the timetable is the better guess.
const REALTIME_MAX_AGE_MS = 10 * 60 * 1000;
const TIMETABLE_TIMEOUT_MS = 120 * 1000;
const REALTIME_TIMEOUT_MS = 20 * 1000;
const EMPTY_INDEX = { byStation: new Map(), trips: new Map() };

export class AstuceService {
  /**
   * @param {object} [options]
   * @param {typeof fetch} [options.fetch] HTTP client (injected by the tests)
   * @param {string} [options.dataDir] writable directory for the cache
   * @param {() => number} [options.now] clock, epoch milliseconds
   */
  constructor({ fetch = globalThis.fetch, dataDir = '/data', now = () => Date.now() } = {}) {
    this.fetch = fetch;
    this.dataDir = dataDir;
    this.now = now;
    this.network = null;
    this.networkDate = 0;
    this.lastTimetableAttempt = 0;
    this.realtime = EMPTY_INDEX;
    this.alerts = [];
    this.alertsAvailable = false;
    this.feeds = new Map();
    this.lastRealtimeFetch = 0;
    this.realtimeStatus = { ok: 0, failed: 0 };
    this._loading = null;
  }

  get cacheFile() {
    return join(this.dataDir, TIMETABLE_CACHE_FILE);
  }

  async _download(url, timeoutMs) {
    const response = await this.fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': 'gladys-astuce-rouen' },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} on ${new URL(url).pathname}`);
    }
    return Buffer.from(await response.arrayBuffer());
  }

  _setNetwork(network, date) {
    this.network = network;
    this.networkDate = date;
    // Trip ids belong to one timetable version: re-index the real time.
    this._rebuildRealtime();
  }

  /**
   * Make sure the timetable is loaded and recent: read the /data cache at
   * startup, download a new one once a day. A failed download keeps the
   * timetable already loaded; it only throws when there is none.
   *
   * @param {{ force?: boolean }} [options] force: download now
   */
  async ensureNetwork({ force = false } = {}) {
    if (this._loading) return this._loading;
    this._loading = this._ensureNetwork(force).finally(() => {
      this._loading = null;
    });
    return this._loading;
  }

  async _ensureNetwork(force) {
    const now = this.now();
    if (!this.network && !force) {
      await this._loadCache();
    }
    const fresh = this.network && now - this.networkDate < TIMETABLE_MAX_AGE_MS;
    if (fresh && !force) return this.network;
    if (this.network && !force && now - this.lastTimetableAttempt < TIMETABLE_RETRY_MS) {
      return this.network;
    }
    this.lastTimetableAttempt = now;
    try {
      const zip = await this._download(ASTUCE_FEEDS.timetable, TIMETABLE_TIMEOUT_MS);
      const network = parseGtfs(zip);
      this._setNetwork(network, now);
      logger.info(
        `Timetable ${network.feedVersion} loaded: ${network.routeCount} lines, ${network.stationCount} stations`,
      );
      await this._writeCache(zip);
    } catch (err) {
      // A forced download (the user's button) reports its failure.
      if (!this.network || force) {
        throw new Error(`Astuce timetable unavailable: ${err.message}`, { cause: err });
      }
      logger.warn(`Timetable download failed, keeping the cached one: ${err.message}`);
    }
    return this.network;
  }

  async _loadCache() {
    try {
      const { mtimeMs } = await stat(this.cacheFile);
      const network = parseGtfs(await readFile(this.cacheFile));
      this._setNetwork(network, mtimeMs);
      logger.info(`Timetable ${network.feedVersion} loaded from the cache`);
    } catch (err) {
      if (err.code !== 'ENOENT') {
        logger.warn(`Ignoring the timetable cache: ${err.message}`);
      }
    }
  }

  async _writeCache(zip) {
    try {
      await mkdir(this.dataDir, { recursive: true });
      // Write then rename: a crash mid-write never leaves a truncated cache.
      const temporary = `${this.cacheFile}.tmp`;
      await writeFile(temporary, zip);
      await rename(temporary, this.cacheFile);
    } catch (err) {
      logger.warn(`Cannot cache the timetable: ${err.message}`);
    }
  }

  /**
   * Fetch the real-time feeds (trip updates of every operator, alerts), at
   * most every 25 seconds unless forced. A failed feed keeps its last data
   * for a few minutes.
   *
   * @returns {Promise<{ ok: number, failed: number }>} feeds fetched / failed
   */
  async refreshRealtime({ force = false } = {}) {
    const now = this.now();
    if (!force && now - this.lastRealtimeFetch < REALTIME_MIN_INTERVAL_MS) {
      return this.realtimeStatus;
    }
    this.lastRealtimeFetch = now;
    const urls = [...ASTUCE_FEEDS.tripUpdates, ASTUCE_FEEDS.alerts];
    const results = await Promise.allSettled(
      urls.map(async (url) => decodeFeed(await this._download(url, REALTIME_TIMEOUT_MS))),
    );
    let ok = 0;
    let failed = 0;
    results.forEach((result, index) => {
      const url = urls[index];
      if (result.status === 'fulfilled') {
        ok += 1;
        this.feeds.set(url, { feed: result.value, date: now });
      } else {
        failed += 1;
        logger.warn(`Real-time feed ${new URL(url).search} failed: ${result.reason?.message}`);
      }
    });
    for (const [url, { date }] of this.feeds) {
      if (now - date > REALTIME_MAX_AGE_MS) this.feeds.delete(url);
    }
    const alertsFeed = this.feeds.get(ASTUCE_FEEDS.alerts);
    this.alerts = alertsFeed?.feed.alerts ?? [];
    // Without a recent alerts feed, "no alert" means "unknown", not "ended".
    this.alertsAvailable = alertsFeed !== undefined && alertsFeed.date === now;
    this._rebuildRealtime();
    this.realtimeStatus = { ok, failed };
    return this.realtimeStatus;
  }

  _rebuildRealtime() {
    if (!this.network) {
      this.realtime = EMPTY_INDEX;
      return;
    }
    const tripFeeds = ASTUCE_FEEDS.tripUpdates
      .map((url) => this.feeds.get(url)?.feed)
      .filter(Boolean);
    this.realtime = buildRealtimeIndex(this.network, tripFeeds);
  }

  /** True when at least one trip-updates feed is fresh. */
  get hasRealtime() {
    return ASTUCE_FEEDS.tripUpdates.some((url) => this.feeds.has(url));
  }

  /**
   * Next departures of a board (see src/departures.js).
   * @param {{ stationId: string, routeId: string, directionId: string }} board
   */
  departures(board, { limit = 6 } = {}) {
    if (!this.network) return [];
    return nextDepartures(this.network, this.realtime, board, Math.floor(this.now() / 1000), {
      limit,
    });
  }

  /** Active traffic alerts concerning a board. */
  alertsFor(board) {
    if (!this.network) return [];
    return alertsForBoard(this.network, this.alerts, board, Math.floor(this.now() / 1000));
  }
}
