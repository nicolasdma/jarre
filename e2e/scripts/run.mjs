#!/usr/bin/env node
/**
 * npm run e2e:local -- [--reuse-server] [--keep-server] [--keep-state] [--viewports desktop,mobile] [--round N] [-- <playwright args>]
 *
 * 1. Brings the local Convex backend up with this working tree's convex/ (`npm run e2e:up` first, once).
 * 2. Copies the working tree, rebuilds if anything changed, serves it on :3117.
 * 3. Resets the test user's learner state (local backend), then runs the walk once per viewport (desktop-1440, then mobile-390),
 *    each in its own Playwright invocation (each signs in fresh).
 * 4. Writes e2e/report/latest.json (+ screenshots in
 *    ~/Desktop/_revisar/jarre-loop/round-<N>/) and stops the app server (the backend stays: `npm run e2e:down`).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { APP_PORT, E2E_DIR, REPO, e2eAuthMode, loadE2eEnv } from '../lib/env.mjs';
import { backendEnv, clearTables, ensureBackend, inlineQuery } from '../lib/convex.mjs';
import { APP_DIR, BASE_URL, buildApp, isUp, startServer, stopServer, syncApp } from '../lib/server.mjs';

const argv = process.argv.slice(2);
const sep = argv.indexOf('--');
const own = sep >= 0 ? argv.slice(0, sep) : argv;
const passthrough = sep >= 0 ? argv.slice(sep + 1) : [];
const has = (f) => own.includes(f);
const opt = (f, d) => {
  const i = own.indexOf(f);
  return i >= 0 ? own[i + 1] : d;
};

const env = loadE2eEnv();
// Same code and env as the last run: reused as it is; otherwise pushed again (a few seconds).
await ensureBackend(backendEnv({ serviceKey: env.JARRE_SERVICE_KEY, openSecret: env.JARRE_OPEN_SIGNIN_SECRET, userId: env.E2E_USER_ID, appOrigin: `http://127.0.0.1:${APP_PORT}` }));
console.log(`auth mode: ${e2eAuthMode()}`);

console.log(`load average: ${os.loadavg().map((n) => n.toFixed(1)).join(' ')} (${os.cpus().length} cpus)`);
if (!(has('--reuse-server') && (await isUp()))) {
  await stopServer();
  const changed = syncApp();
  const built = existsSync(join(APP_DIR, '.e2e-built-at'));
  if (changed > 0 || !built || has('--build')) {
    console.log(`building the app copy (${changed} paths changed)…`);
    const ms = buildApp();
    console.log(`built in ${(ms / 1000).toFixed(0)} s`);
  }
  await startServer();
}
console.log(`app: ${BASE_URL}`);

// Every run starts from the same learner state: what a previous run answered
// (quizzes, before-reading questions, step progress, evaluations, voice
// sessions, XP) is wiped, in the LOCAL backend only. The deployment holds the
// test user alone (checked below), so emptying these tables is wiping that
// user's state. Enrolled cards and concept progress come from the seed
// (`npm run e2e:up`). The child tables Postgres removed by cascade are listed
// with their parent (evaluation questions and responses, transcripts), and so
// are the daily counters Convex keeps beside them (usage_daily, voice_daily).
const RUN_STATE_TABLES = [
  'learn_progress', 'evaluations', 'evaluation_questions', 'evaluation_responses', 'exercise_results',
  'voice_sessions', 'voice_transcripts', 'learner_evidence', 'voice_daily', 'xp_events', 'token_usage', 'usage_daily',
  'consumption_log', 'mastery_history', 'section_annotations', 'resource_notes', 'insight_suggestions', 'learner_concept_memory',
];
function resetLearnerState() {
  if (has('--keep-state')) return;
  const ids = inlineQuery('(await ctx.db.query("user_profiles").take(5)).map((p) => p.id)');
  if (!Array.isArray(ids) || ids.some((id) => id !== env.E2E_USER_ID)) {
    throw new Error(`the local backend holds profiles other than the test user (${JSON.stringify(ids)}): refusing to clear tables`);
  }
  clearTables(RUN_STATE_TABLES);
  console.log(`learner state reset for the test user (${RUN_STATE_TABLES.length} tables)`);
}

const reportDir = join(E2E_DIR, 'report');
rmSync(join(reportDir, 'raw'), { recursive: true, force: true });
rmSync(join(reportDir, 'run-meta.json'), { force: true });

const projects = { desktop: 'desktop-1440', mobile: 'mobile-390' };
const viewports = opt('--viewports', 'desktop,mobile').split(',');
let worst = 0;
for (const [i, v] of viewports.entries()) {
  const project = projects[v] ?? v;
  console.log(`\n▸ ${project}`);
  resetLearnerState(); // each viewport starts from the same state
  if (!(await isUp())) {
    console.log('app server was down: starting it again');
    await startServer();
  }
  const r = spawnSync(join(REPO, 'node_modules', '.bin', 'playwright'), ['test', '-c', join(E2E_DIR, 'playwright.config.ts'), `--project=${project}`, ...passthrough], {
    cwd: REPO,
    stdio: 'inherit',
    env: { ...process.env, E2E_ROUND: opt('--round', process.env.E2E_ROUND ?? '0'), E2E_KEEP_META: i > 0 ? '1' : '0' },
  });
  worst = Math.max(worst, r.status ?? 1);
}

if (!has('--keep-server')) {
  await stopServer();
  console.log('app server stopped (the local backend stays up: `npm run e2e:down` stops it)');
}
const latest = join(reportDir, 'latest.json');
if (existsSync(latest)) {
  const { totals } = JSON.parse(readFileSync(latest, 'utf8'));
  console.log(`\nreport: ${latest}\n${JSON.stringify(totals)}`);
}
process.exit(worst);
