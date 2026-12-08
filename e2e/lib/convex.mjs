/**
 * The local Convex backend the e2e harness runs against (plan 5.3, frente T).
 *
 * One anonymous local deployment of the Convex CLI, on its own ports (3230 for
 * the API, 3231 for HTTP actions; 3210 is the landing's, 3220/3221 the
 * migration rehearsal's), living in $JARRE_E2E_HOME/backend: a copy of
 * `convex/` and `src/` (convex/ imports a few modules from src/), the CLI's
 * `.env.local` (CONVEX_DEPLOYMENT=anonymous:…) and the data in
 * `.convex/local/default`. Nothing of it is in the repo, and no Convex account
 * is involved: CONVEX_AGENT_MODE=anonymous, and every variable that could
 * point the CLI at a cloud deployment is removed from its env.
 *
 * Lifecycle:
 *   ensureBackend()  copies the code, sets the deployment's env, starts
 *                    `convex dev` detached (it owns the backend process) and
 *                    waits for the first successful push. A running backend
 *                    with the same code and env is reused.
 *   stopBackend()    stops it; the data stays.
 *   wipeBackend()    stops it and deletes the whole backend dir (data included).
 *
 * The test sign-in (`mintSession`) is test-only by construction: it calls the
 * auth component's `_internal_dangerous_signIn` through `convex run`, which
 * needs the deployment's admin key. The CLI reads that key from the local
 * deployment's own config; production needs CONVEX_DEPLOY_KEY, which this
 * module strips from every child. No route of the app reaches that mutation.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { E2E_HOME, REPO, e2eAuthMode, parseEnvFile } from './env.mjs';

export const CONVEX_CLOUD_PORT = 3230;
export const CONVEX_SITE_PORT = 3231;
export const CONVEX_URL = `http://127.0.0.1:${CONVEX_CLOUD_PORT}`;
export const CONVEX_SITE_URL = `http://127.0.0.1:${CONVEX_SITE_PORT}`;

export const BACKEND_DIR = join(E2E_HOME, 'backend');
export const BACKEND_LOG = join(E2E_HOME, 'backend.log');
const BACKEND_PID = join(E2E_HOME, 'backend.pid');
/** What the running backend was started with (code and env), so a run can tell whether to restart it. */
const BACKEND_STAMP = join(E2E_HOME, 'backend.stamp');
const CONVEX_BIN = join(REPO, 'node_modules', '.bin', 'convex');

/** Ports the harness never gives a backend: the landing's and the rehearsal's. */
const FOREIGN_PORTS = new Set([3210, 3211, 3220, 3221]);

/** Variables that could make the CLI talk to a cloud deployment or another local one. */
const CLI_STRIPPED = [
  'CONVEX_DEPLOY_KEY',
  'CONVEX_DEPLOYMENT',
  'CONVEX_URL',
  'CONVEX_SITE_URL',
  'NEXT_PUBLIC_CONVEX_URL',
  'CONVEX_SELF_HOSTED_URL',
  'CONVEX_SELF_HOSTED_ADMIN_KEY',
  'CONVEX_OVERRIDE_ACCESS_TOKEN',
];

function cliEnv() {
  const env = { ...process.env };
  for (const key of CLI_STRIPPED) delete env[key];
  // Strip the harness net guard: the CLI downloads the backend binary on first use.
  delete env.NODE_OPTIONS;
  env.CONVEX_AGENT_MODE = 'anonymous';
  return env;
}

const PORT_ARGS = ['--local-cloud-port', String(CONVEX_CLOUD_PORT), '--local-site-port', String(CONVEX_SITE_PORT)];

/**
 * The guard every backend operation goes through: the backend dir belongs to
 * an anonymous local deployment on the harness ports, never anything else.
 */
export function assertLocalBackend() {
  const cliEnvFile = parseEnvFile(join(BACKEND_DIR, '.env.local'));
  const deployment = cliEnvFile.CONVEX_DEPLOYMENT ?? '';
  if (!/^anonymous:anonymous-[a-z0-9-]+$/.test(deployment)) {
    throw new Error(`e2e guard: ${BACKEND_DIR} is not an anonymous local deployment (CONVEX_DEPLOYMENT=${JSON.stringify(deployment.split(':')[0])}…)`);
  }
  const config = JSON.parse(readFileSync(join(BACKEND_DIR, '.convex', 'local', 'default', 'config.json'), 'utf8'));
  if (config.ports?.cloud !== CONVEX_CLOUD_PORT || config.ports?.site !== CONVEX_SITE_PORT) {
    throw new Error(`e2e guard: the local deployment is on ports ${config.ports?.cloud}/${config.ports?.site}, not ${CONVEX_CLOUD_PORT}/${CONVEX_SITE_PORT}`);
  }
  for (const port of [config.ports.cloud, config.ports.site]) {
    if (FOREIGN_PORTS.has(port)) throw new Error(`e2e guard: port ${port} belongs to another backend`);
  }
  return { deploymentName: config.deploymentName ?? deployment.split(':')[1] };
}

/** Run the Convex CLI in the backend dir. Throws with its output on failure unless `allowFail`. */
export function convexCli(args, { input, allowFail = false, guard = true } = {}) {
  if (guard) assertLocalBackend();
  const r = spawnSync(CONVEX_BIN, args, { cwd: BACKEND_DIR, env: cliEnv(), input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 && !allowFail) {
    throw new Error(`convex ${args[0]} ${args[1] ?? ''} failed (${r.status}):\n${(r.stdout ?? '').slice(-2000)}\n${(r.stderr ?? '').slice(-2000)}`);
  }
  return r;
}

/** rsync what a push needs into the backend dir; returns a hash of its content. */
function syncBackendCode() {
  mkdirSync(BACKEND_DIR, { recursive: true });
  for (const dir of ['convex', 'src']) {
    const r = spawnSync('rsync', ['-a', '--delete', '--checksum', `${join(REPO, dir)}/`, `${join(BACKEND_DIR, dir)}/`], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`rsync ${dir} failed: ${r.stderr}`);
  }
  for (const file of ['package.json', 'tsconfig.json']) writeFileSync(join(BACKEND_DIR, file), readFileSync(join(REPO, file)));
  const modules = join(BACKEND_DIR, 'node_modules');
  if (!existsSync(modules) || !lstatSync(modules).isSymbolicLink()) {
    rmSync(modules, { recursive: true, force: true });
    symlinkSync(realpathSync(join(REPO, 'node_modules')), modules);
  }
  // The code a push sends: every file under the copied convex/ and src/.
  const hash = createHash('sha1');
  for (const dir of ['convex', 'src']) {
    for (const rel of readdirSync(join(BACKEND_DIR, dir), { recursive: true }).map(String).sort()) {
      const path = join(BACKEND_DIR, dir, rel);
      if (!statSync(path).isFile()) continue;
      hash.update(`${dir}/${rel}\0`).update(readFileSync(path));
    }
  }
  return hash.digest('hex');
}

export async function backendUp() {
  try {
    const res = await fetch(`${CONVEX_URL}/instance_name`, { signal: AbortSignal.timeout(3000) });
    return res.ok ? (await res.text()).trim() : null;
  } catch {
    return null;
  }
}

/** The first time: let the CLI create the anonymous deployment on the harness ports. Its first push fails (no env yet). */
function configureOnce() {
  if (existsSync(join(BACKEND_DIR, '.convex', 'local', 'default', 'config.json'))) return;
  console.log('  creating the anonymous local deployment (first run downloads the backend binary)');
  const r = convexCli(['dev', '--once', ...PORT_ARGS, '--typecheck', 'disable', '--codegen', 'disable', '--tail-logs', 'disable'], { allowFail: true, guard: false });
  const out = `${r.stdout}\n${r.stderr}`;
  if (r.status !== 0 && !/declared as required in convex\.config\.ts/.test(out)) {
    throw new Error(`could not create the local deployment:\n${out.slice(-3000)}`);
  }
}

/** Set the deployment's environment variables (live when the backend runs; with it down, the CLI starts it for the call). */
export function setBackendEnv(vars) {
  const envFile = join(E2E_HOME, 'backend-env');
  writeFileSync(envFile, Object.entries(vars).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
  try {
    convexCli(['env', 'set', '--from-file', envFile, '--force']);
  } finally {
    rmSync(envFile, { force: true });
  }
}

export function removeBackendEnv(name) {
  convexCli(['env', 'remove', name]);
}

/**
 * Up, with this code and this env. `env` are the deployment's environment
 * variables (convex/convex.config.ts), all local test values. A backend that
 * runs the same code is reused (its env is set again, live); different code
 * restarts it.
 */
export async function ensureBackend(env) {
  const codeHash = syncBackendCode();
  configureOnce();
  const { deploymentName } = assertLocalBackend();

  const running = await backendUp();
  if (running && running !== deploymentName) throw new Error(`e2e guard: another backend (${running}) answers on ${CONVEX_URL}`);
  if (running && existsSync(BACKEND_STAMP) && readFileSync(BACKEND_STAMP, 'utf8') === codeHash) {
    setBackendEnv(env);
    console.log(`  backend already up on ${CONVEX_URL} with this code`);
    return { reused: true };
  }
  if (running) await stopBackend();

  // Before the first push: the push checks the variables convex.config.ts requires.
  setBackendEnv(env);

  const log = openSync(BACKEND_LOG, 'w');
  const child = spawn(CONVEX_BIN, ['dev', ...PORT_ARGS, '--typecheck', 'disable', '--codegen', 'disable', '--tail-logs', 'disable'], {
    cwd: BACKEND_DIR,
    env: cliEnv(),
    stdio: ['ignore', log, log],
    detached: true,
  });
  child.unref();
  closeSync(log);
  writeFileSync(BACKEND_PID, String(child.pid));
  let exited = null;
  child.on('exit', (code) => (exited = code ?? -1));

  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    const text = existsSync(BACKEND_LOG) ? readFileSync(BACKEND_LOG, 'utf8') : '';
    if (/Convex functions ready!/.test(text)) {
      writeFileSync(BACKEND_STAMP, codeHash);
      console.log(`  backend up on ${CONVEX_URL} (pid ${child.pid}, log ${BACKEND_LOG})`);
      return { reused: false, pid: child.pid };
    }
    if (exited !== null || /✖|\[ERROR\]/.test(text)) {
      await stopBackend();
      const hint = /Schema validation failed/.test(text)
        ? '\nThe schema changed under data seeded by older code: start over with `npm run e2e:up -- --wipe`.'
        : '';
      throw new Error(`the local backend did not come up (exit ${exited}). ${BACKEND_LOG}:\n${text.slice(-3000)}${hint}`);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  await stopBackend();
  throw new Error(`the local backend did not push within 240 s (log: ${BACKEND_LOG})`);
}

/** The deployment's env (convex/convex.config.ts) for this harness: all local test values. */
export function backendEnv({ serviceKey, openSecret, userId, appOrigin }) {
  return {
    JARRE_SERVICE_KEY: serviceKey,
    ALLOWED_USER_IDS: userId,
    SITE_URL: appOrigin,
    // Open mode (the app's default): the owner is the test user, and only the harness app holds the secret.
    JARRE_AUTH_MODE: e2eAuthMode(),
    JARRE_OPEN_SIGNIN_SECRET: openSecret,
    JARRE_OWNER_ID: userId,
    // Required by convex/convex.config.ts; never used: the harness does not sign in with Google.
    AUTH_GOOGLE_CLIENT_ID: 'e2e-unused',
    AUTH_GOOGLE_CLIENT_SECRET: 'e2e-unused',
  };
}

/** Stop `convex dev` and the backend it owns. The data stays in the backend dir. */
export async function stopBackend() {
  rmSync(BACKEND_STAMP, { force: true });
  if (existsSync(BACKEND_PID)) {
    const pid = Number(readFileSync(BACKEND_PID, 'utf8'));
    for (const target of [-pid, pid]) {
      try {
        process.kill(target, 'SIGTERM');
      } catch {
        /* gone */
      }
    }
    rmSync(BACKEND_PID, { force: true });
  }
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && (await backendUp())) await new Promise((r) => setTimeout(r, 300));
  // Whatever still listens on the harness ports is a leftover of ours (the guard keeps them ours).
  for (const port of [CONVEX_CLOUD_PORT, CONVEX_SITE_PORT]) {
    const r = spawnSync('lsof', [`-tiTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
    for (const pid of r.stdout.split('\n').filter(Boolean)) {
      try {
        process.kill(Number(pid), 'SIGKILL');
      } catch {
        /* gone */
      }
    }
  }
}

/** Stop the backend and delete its dir: code copy, CLI selection and data. */
export async function wipeBackend() {
  await stopBackend();
  rmSync(BACKEND_DIR, { recursive: true, force: true });
  rmSync(BACKEND_LOG, { force: true });
}

/** `convex run` against the local deployment; returns the parsed JSON result. */
export function runFunction(name, args = {}, { component } = {}) {
  const r = convexCli(['run', ...(component ? ['--component', component] : []), name, JSON.stringify(args)]);
  const out = r.stdout.trim();
  return out ? JSON.parse(out) : null;
}

/** A readonly inline query (admin), returning its JSON result. */
export function inlineQuery(source) {
  const r = convexCli(['run', '--inline-query', source]);
  const out = r.stdout.trim();
  return out ? JSON.parse(out) : null;
}

/** Empty several tables in one import (a ZIP with an empty documents.jsonl per table). */
export function clearTables(tables) {
  const dir = join(E2E_HOME, 'clear-tables');
  rmSync(dir, { recursive: true, force: true });
  for (const t of tables) {
    mkdirSync(join(dir, t), { recursive: true });
    writeFileSync(join(dir, t, 'documents.jsonl'), '');
  }
  const zip = join(E2E_HOME, 'clear-tables.zip');
  rmSync(zip, { force: true });
  const z = spawnSync('zip', ['-q', '-r', zip, '.'], { cwd: dir, encoding: 'utf8' });
  if (z.status !== 0) throw new Error(`zip failed: ${z.stderr}`);
  try {
    convexCli(['import', '--replace', '-y', zip]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(zip, { force: true });
  }
}

/** Session lifetimes: the ones convex/auth.ts gives a Google sign-in (1 h access token). */
const SESSION_TTL = {
  accessTokenTtlSeconds: 3600,
  refreshInactivityTimeoutSeconds: 30 * 24 * 3600,
  sessionMaxLifetimeSeconds: 30 * 24 * 3600,
};

/**
 * TEST ONLY: open a session for a stored profile, the way a finished Google
 * sign-in does (the same mutation tests/convex/harness.ts uses on
 * convex-test). `profileDocId` is the profile's Convex `_id`.
 * Returns the token bundle: { accessToken, refreshToken, refreshTokenExpiresAt, userId }.
 */
export function mintSession(profileDocId) {
  return runFunction(
    'public:_internal_dangerous_signIn',
    { claims: { method: 'google', profile: {} }, componentPath: 'authGoogle', userId: profileDocId, ...SESSION_TTL },
    { component: 'auth' },
  );
}

/** The two cookies the app's auth proxy reads (@convex-dev/auth/ssr), for a Playwright context on the app's host. */
export function sessionCookies(bundle, host = '127.0.0.1') {
  const common = { domain: host, path: '/', httpOnly: true, secure: false, sameSite: /** @type {'Lax'} */ ('Lax'), expires: Math.floor(bundle.refreshTokenExpiresAt / 1000) };
  return [
    { name: '__convexAuthJWT', value: bundle.accessToken, ...common },
    { name: '__convexAuthRefreshToken', value: bundle.refreshToken, ...common },
  ];
}
