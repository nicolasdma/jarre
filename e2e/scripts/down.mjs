#!/usr/bin/env node
/**
 * npm run e2e:down -- [--wipe]
 * Stops the harness app server and the local Convex backend. The backend's
 * data stays in $JARRE_E2E_HOME/backend; `--wipe` deletes that dir too (the
 * next `e2e:up` starts from an empty deployment).
 */
import { stopServer } from '../lib/server.mjs';
import { stopBackend, wipeBackend } from '../lib/convex.mjs';

await stopServer();
if (process.argv.includes('--wipe')) {
  await wipeBackend();
  console.log('app server and local backend stopped; backend dir deleted');
} else {
  await stopBackend();
  console.log('app server and local backend stopped (data kept: `npm run e2e:down -- --wipe` deletes it)');
}
