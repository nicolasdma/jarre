/**
 * The e2e harness environment: one git-ignored file, `.env.e2e.local`, written
 * by `npm run e2e:up` for the LOCAL Convex backend (e2e/lib/convex.mjs).
 *
 * Every script that talks to a backend goes through `loadE2eEnv()`, which
 * refuses to return anything whose Convex URL is not a loopback address. The
 * hosted deployments (production and the owner's) are never reachable from
 * this harness.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const E2E_DIR = join(REPO, 'e2e');
export const ENV_FILE = join(REPO, '.env.e2e.local');
/** Where the app copy, the backend, the seed cwd and the logs live (outside the repo: no tsconfig/turbopack overlap). */
export const E2E_HOME = process.env.JARRE_E2E_HOME ?? join(os.homedir(), '.cache', 'jarre-e2e');
export const APP_PORT = Number(process.env.E2E_APP_PORT ?? 3117);
/** Ports the harness never binds. */
export const RESERVED_PORTS = new Set([3005, 3107]); // owner's dev server; scripts/perf/measure-learn.mjs

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function isLoopbackUrl(value) {
  try {
    return LOOPBACK.has(new URL(value).hostname);
  } catch {
    return false;
  }
}

export function assertLocalConvex(url) {
  if (!url || !isLoopbackUrl(url)) {
    throw new Error(`e2e guard: refusing Convex URL ${JSON.stringify(url)}: the harness only talks to a local backend (127.0.0.1/localhost).`);
  }
  if (/convex\.(cloud|site)/i.test(url)) throw new Error(`e2e guard: hosted Convex URL refused: ${url}`);
}

/** @returns {Record<string, string>} */
export function parseEnvFile(path) {
  /** @type {Record<string, string>} */
  const out = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return out;
}

export function writeEnvFile(path, values, header) {
  const lines = [header, ...Object.entries(values).map(([k, v]) => `${k}=${v}`), ''];
  writeFileSync(path, lines.join('\n'), { mode: 0o600 });
}

/**
 * The harness env, guarded. Throws if `.env.e2e.local` is missing or not local.
 * @returns {Record<string, string>}
 */
export function loadE2eEnv() {
  if (!existsSync(ENV_FILE)) throw new Error(`${ENV_FILE} is missing: run \`npm run e2e:up\` first.`);
  const env = parseEnvFile(ENV_FILE);
  assertLocalConvex(env.NEXT_PUBLIC_CONVEX_URL);
  for (const key of ['JARRE_SERVICE_KEY', 'JARRE_OPEN_SIGNIN_SECRET', 'E2E_USER_EMAIL', 'E2E_USER_ID', 'E2E_PROFILE_DOC_ID']) {
    if (!env[key]) throw new Error(`${ENV_FILE}: ${key} is missing: run \`npm run e2e:up\`.`);
  }
  return env;
}

/**
 * Variables the owner's `.env.local` sets. The app server gets every one of
 * them explicitly (process env wins over Next's .env loading), so nothing from
 * the real file can leak into a harness process even if it is read.
 */
export const SECRET_VARS = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_DB_PASSWORD',
  'DEEPSEEK_API_KEY',
  'KIMI_API_KEY',
  'GEMINI_API_KEY',
  'DEEPL_API_KEY',
  'YOUTUBE_API_KEY',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'LEMONSQUEEZY_API_KEY',
  'LEMONSQUEEZY_WEBHOOK_SECRET',
  'VOICE_SESSION_TOKEN_SECRET',
  'NEXT_PUBLIC_CONVEX_URL',
  'CONVEX_URL',
  'CONVEX_SITE_URL',
  'CONVEX_DEPLOY_KEY',
  'CONVEX_DEPLOYMENT',
  'CONVEX_SELF_HOSTED_URL',
  'CONVEX_SELF_HOSTED_ADMIN_KEY',
  'JARRE_SERVICE_KEY',
  'JARRE_AUTH_MODE',
  'JARRE_OPEN_SIGNIN_SECRET',
  'JARRE_OWNER_ID',
  'AUTH_GOOGLE_CLIENT_ID',
  'AUTH_GOOGLE_CLIENT_SECRET',
];

export const NET_GUARD = join(E2E_DIR, 'server', 'net-guard.mjs');

/**
 * How a session appears in the harness (src/lib/auth-mode.ts): `open`, the
 * app's default, where a page with no session gets the test user's; or
 * `google` (`E2E_AUTH_MODE=google npm run e2e:local`), where the walk also
 * signs out and expects the login page. Both the backend and the app get it.
 */
export function e2eAuthMode() {
  return process.env.E2E_AUTH_MODE === 'google' ? 'google' : 'open';
}

/**
 * Process env for any harness child (seed, app server): local Convex, fake model keys, net guard preloaded.
 */
export function childEnv(env, extra = {}) {
  // `extra.NODE_OPTIONS = ''` opts out of the preload through NODE_OPTIONS (the
  // caller then passes `--import NET_GUARD` itself): NODE_OPTIONS reaches
  // worker threads too, and an --import there makes Node load a `.ts` worker
  // entry as ESM (the seed's coding verifier breaks).
  const out = { ...process.env };
  for (const key of SECRET_VARS) out[key] = '';
  Object.assign(out, {
    NEXT_PUBLIC_CONVEX_URL: env.NEXT_PUBLIC_CONVEX_URL,
    JARRE_SERVICE_KEY: env.JARRE_SERVICE_KEY,
    JARRE_AUTH_MODE: e2eAuthMode(),
    // Open mode: what the app server presents to the LOCAL backend to open the test user's session.
    JARRE_OPEN_SIGNIN_SECRET: env.JARRE_OPEN_SIGNIN_SECRET,
    // Fake keys: every call is answered by e2e/server/net-guard.mjs, never by a provider.
    DEEPSEEK_API_KEY: 'e2e-fake-deepseek',
    GEMINI_API_KEY: 'e2e-fake-gemini',
    DEEPL_API_KEY: 'e2e-fake-deepl:fx',
    VOICE_SESSION_TOKEN_SECRET: 'e2e-voice-session-secret-0123456789abcdef',
    ALLOWED_USER_IDS: env.ALLOWED_USER_IDS ?? env.E2E_USER_ID,
    NEXT_TELEMETRY_DISABLED: '1',
    JARRE_E2E: '1',
    E2E_NET_LOG: join(E2E_HOME, 'net-guard.log'),
    NODE_OPTIONS: [process.env.NODE_OPTIONS ?? '', `--import=${NET_GUARD}`].join(' ').trim(),
    ...extra,
  });
  assertLocalConvex(out.NEXT_PUBLIC_CONVEX_URL);
  return out;
}
