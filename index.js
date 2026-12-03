// -----------------------------------------------------------------------------
// Entry point of the Astuce Rouen integration for Gladys Assistant.
//
// SDK wiring only: build the SDK client (connection, auth and reconnection are
// handled by the SDK, from the GLADYS_* environment variables the supervisor
// provides) and the Astuce open data client, register the handlers
// (src/app.js) BEFORE connect(), then connect.
// -----------------------------------------------------------------------------

import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { AstuceService } from './src/astuce.js';
import { createApp } from './src/app.js';

const gladys = new GladysIntegration();

// The timetable cache lives in /data, the only writable volume of the
// container (DATA_DIR overrides it for a local run).
const service = new AstuceService({ dataDir: process.env.DATA_DIR ?? '/data' });

const app = createApp(gladys, service);

// The SDK disconnects cleanly and exits with code 0 on SIGTERM/SIGINT.
gladys.handleShutdown((signal) => {
  logger.info(`Received ${signal} -> graceful shutdown`);
  app.stop();
});

logger.info('Starting the Astuce Rouen integration...');
gladys.connect().catch((err) => {
  logger.error('Initial connection failed', err);
  process.exit(1);
});
