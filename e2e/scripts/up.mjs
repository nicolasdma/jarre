#!/usr/bin/env node
/**
 * npm run e2e:up — the local, isolated backend the e2e suite runs against.
 *
 *   1. A local Convex backend (e2e/lib/convex.mjs): an anonymous local
 *      deployment on ports 3230/3231 in $JARRE_E2E_HOME/backend, with this
 *      working tree's convex/ pushed and test-only env (a random service key,
 *      the test user as the only allowed id, placeholder Google credentials:
 *      the harness never signs in with Google).
 *   2. One test user, made by the app's own `users:createUser` (what a first
 *      Google sign-in runs; sign-up is opened on the local deployment for that
 *      one call): random email, kept with its uuid in `.env.e2e.local`
 *      (git-ignored, mode 600), never printed. It signs in through the
 *      test-only path of e2e/lib/convex.mjs (`mintSession`).
 *   3. The lessons the owner studies, loaded with the repo's own seed tool
 *      (scripts/seed-lesson.ts) pointed at the local backend, drill audio
 *      stored in the local deployment.
 *
 * Safe by construction: every Convex URL goes through assertLocalConvex, the
 * CLI only ever sees the anonymous local deployment of the backend dir, and
 * the seed runs with e2e/server/net-guard.mjs preloaded, which refuses any
 * non-loopback request even if a stray env file were read.
 *
 * Flags: --no-seed, --lessons <a.json,b.json>, --wipe (start from an empty deployment)
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';
import { E2E_HOME, ENV_FILE, NET_GUARD, REPO, APP_PORT, assertLocalConvex, childEnv, parseEnvFile, writeEnvFile } from '../lib/env.mjs';
import { CONVEX_URL, backendEnv, ensureBackend, inlineQuery, removeBackendEnv, runFunction, setBackendEnv, wipeBackend } from '../lib/convex.mjs';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

const LESSON_ROOT = join(os.homedir(), 'Desktop', 'demaria', '50-aprender', 'entrevistas');
/** The two lessons the owner uses now and one older one (different shape: no code tabs). */
export const DEFAULT_LESSONS = [
  join(LESSON_ROOT, '2026-11-3y-health-tecnica', 'leccion-3y-health-tecnica-v2.json'),
  join(LESSON_ROOT, '2026-11-3y-health-tecnica', 'repaso', 'leccion-3y-health-tecnica-repaso.json'),
  join(LESSON_ROOT, '2026-11-3y-health', 'leccion-3y-health.json'),
];

function step(msg) {
  console.log(`\n▸ ${msg}`);
}

// 0. Identity of this harness: generated once, kept in .env.e2e.local ---------
const previous = parseEnvFile(ENV_FILE);
const email = previous.E2E_USER_EMAIL || `e2e-${randomBytes(4).toString('hex')}@jarre.test`;
const serviceKey = (previous.JARRE_SERVICE_KEY ?? '').length >= 32 ? previous.JARRE_SERVICE_KEY : randomBytes(32).toString('hex');
// Open mode: the secret the harness app presents to the local backend (convex/auth.ts `signInAsOwner`).
const openSecret = (previous.JARRE_OPEN_SIGNIN_SECRET ?? '').length >= 32 ? previous.JARRE_OPEN_SIGNIN_SECRET : randomBytes(32).toString('hex');
const appOrigin = `http://127.0.0.1:${APP_PORT}`;

// 1. Backend -----------------------------------------------------------------
if (flag('--wipe')) {
  step('Wiping the local backend (code copy and data)');
  await wipeBackend();
}
step(`Local Convex backend (${CONVEX_URL})`);
assertLocalConvex(CONVEX_URL);
// The allow-list gets the test user's id once it exists (below).
await ensureBackend(backendEnv({ serviceKey, openSecret, userId: previous.E2E_USER_ID || 'e2e-no-user-yet', appOrigin }));

// 2. Test user ---------------------------------------------------------------
step('Test user');
const findProfile = () => inlineQuery(`await ctx.db.query("user_profiles").withIndex("by_email", (q) => q.eq("email", ${JSON.stringify(email)})).unique()`);
let profile = findProfile();
if (profile) {
  console.log('  existing test user');
} else {
  // What a first Google sign-in runs (convex/users.ts), with the claims Google would send.
  setBackendEnv({ JARRE_ALLOW_SIGNUP: '1' });
  try {
    runFunction('users:createUser', { method: { name: 'google', profile: { id: `e2e-${randomBytes(6).toString('hex')}`, email, emailVerified: true, name: 'E2E Test' } } });
  } finally {
    removeBackendEnv('JARRE_ALLOW_SIGNUP');
  }
  profile = findProfile();
  if (!profile) throw new Error('the test user was created but cannot be read back');
  console.log('  test user created');
}
const userId = profile.id;
// The test user is the only allowed account and the owner open mode signs in as.
setBackendEnv({ ALLOWED_USER_IDS: userId, JARRE_OWNER_ID: userId });

writeEnvFile(
  ENV_FILE,
  {
    NEXT_PUBLIC_CONVEX_URL: CONVEX_URL,
    JARRE_SERVICE_KEY: serviceKey,
    JARRE_OPEN_SIGNIN_SECRET: openSecret,
    E2E_USER_EMAIL: email,
    E2E_USER_ID: userId,
    E2E_PROFILE_DOC_ID: profile._id,
    ALLOWED_USER_IDS: userId,
    E2E_APP_PORT: String(APP_PORT),
  },
  '# Written by `npm run e2e:up`. LOCAL Convex backend only (e2e/lib/convex.mjs). Git-ignored. Never commit, never paste.',
);
console.log(`  identity stored in ${ENV_FILE} (not printed)`);

// 3. Lessons -----------------------------------------------------------------
if (!flag('--no-seed')) {
  const lessons = opt('--lessons')?.split(',') ?? DEFAULT_LESSONS;
  const env = parseEnvFile(ENV_FILE);
  // seed-lesson.ts reads `.env.local` from its cwd (override): give it a cwd
  // whose only `.env.local` is the local one.
  const seedCwd = join(E2E_HOME, 'seed-cwd');
  mkdirSync(seedCwd, { recursive: true });
  // The coding verifier's worker preloads `tsx/cjs`, resolved from the cwd.
  if (!existsSync(join(seedCwd, 'node_modules'))) symlinkSync(join(REPO, 'node_modules'), join(seedCwd, 'node_modules'));
  writeFileSync(join(seedCwd, '.env.local'), `# e2e seed cwd: LOCAL backend only\nNEXT_PUBLIC_CONVEX_URL=${CONVEX_URL}\nJARRE_SERVICE_KEY=${serviceKey}\n`, { mode: 0o600 });
  const tsx = join(REPO, 'node_modules', '.bin', 'tsx');
  for (const lesson of lessons) {
    step(`Seed ${lesson.split('/').pop()}`);
    if (!existsSync(lesson)) {
      console.warn(`  missing, skipped: ${lesson}`);
      continue;
    }
    const run = spawnSync(tsx, ['--tsconfig', join(REPO, 'tsconfig.json'), '--import', NET_GUARD, join(REPO, 'scripts', 'seed-lesson.ts'), lesson, '--user', userId], {
      cwd: seedCwd,
      env: childEnv(env, { NODE_OPTIONS: process.env.NODE_OPTIONS ?? '' }),
      stdio: 'inherit',
    });
    if (run.status !== 0) {
      console.error(`  seed failed (${run.status}) for ${lesson}`);
      process.exit(run.status ?? 1);
    }
  }
}

console.log('\nReady. Next: `npm run e2e:local` (builds and serves the app on :' + APP_PORT + ', runs the suite). Stop everything: `npm run e2e:down`.');
