import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { tmpdir } from 'node:os';
import { AstuceService } from '../src/astuce.js';
import { createApp } from '../src/app.js';

test('a configuration Gladys refuses to serve at the connection stops nothing', async (t) => {
  const gladys = createFakeGladys();
  createApp(
    gladys,
    new AstuceService({ dataDir: tmpdir(), fetch: async () => new Response('', { status: 503 }) }),
  );
  t.after(() => gladys.disconnect());
  // The first read is the SDK's own, the next one the integration's.
  const read = gladys.getConfig.bind(gladys);
  let reads = 0;
  gladys.getConfig = async () => {
    reads += 1;
    if (reads > 1) {
      throw new Error('GET /config failed (503)');
    }
    return read();
  };
  await gladys.connect();
  assert.equal(reads, 2);
});
