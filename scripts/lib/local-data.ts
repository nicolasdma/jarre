/**
 * Data for a script that must read the LOCAL e2e backend, never a deployment
 * in the cloud: the Convex URL and service key of `.env.e2e.local` (written
 * by `npm run e2e:up`), and nothing if that URL is not a loopback address.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dataForService, type DataAccess } from '../../src/data';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function isLoopbackUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    return LOOPBACK.has(new URL(value).hostname);
  } catch {
    return false;
  }
}

function parseEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return out;
}

/** Service data on the local e2e backend. Throws before any call if the file is missing or not local. */
export function localServiceData(envFile = '.env.e2e.local'): DataAccess {
  if (!existsSync(envFile)) throw new Error(`${envFile} is missing: run \`npm run e2e:up\` first.`);
  const env = parseEnvFile(envFile);
  const url = env.NEXT_PUBLIC_CONVEX_URL;
  if (!isLoopbackUrl(url)) throw new Error(`${envFile}: NEXT_PUBLIC_CONVEX_URL is not a local backend: refused`);
  if (!env.JARRE_SERVICE_KEY) throw new Error(`${envFile}: JARRE_SERVICE_KEY is missing`);
  // Whatever .env.local said, every call of this process goes to the local backend.
  process.env.NEXT_PUBLIC_CONVEX_URL = url;
  delete process.env.CONVEX_URL;
  process.env.JARRE_SERVICE_KEY = env.JARRE_SERVICE_KEY;
  return dataForService();
}
