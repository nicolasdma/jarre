#!/usr/bin/env node
/**
 * The cutover from Supabase to Convex, as one command that can be repeated
 * (plan 4.5; runbook in docs/plan/2026-12-07-migracion-convex.md, section 4.7).
 *
 *   node --env-file=<.env.local with the Supabase keys> --env-file=<file with CONVEX_DEPLOY_KEY> \
 *     scripts/cutover.mjs --owner-id <uuid> --confirm-deployment <name of the prod deployment>
 *
 * Steps, in this order (each one stops the run if it fails):
 *
 *   project   resolve the PRODUCTION deployment of the Convex project and refuse any other target
 *   env       set the deployment's variables that are not secrets (SITE_URL, JARRE_AUTH_MODE, JARRE_OWNER_ID)
 *   secrets   check, by name only, that every secret is where it must be; stop if one is missing
 *   deploy    npx convex deploy: schema and functions
 *   export    read Supabase (read-only) into a folder outside the repository
 *   import    transform, validate (dry-run) and write to Convex
 *   verify    compare Convex against the export
 *   vercel    print the Vercel variables that must change (it changes none)
 *
 * `env` and `secrets` go before `deploy`, not after: a push is refused while a
 * variable that convex/convex.config.ts declares as required is missing.
 *
 * What it never does: create or set a secret (the owner does, with the
 * commands of the runbook), print one (it reads names, never values, and
 * every line a child prints is scrubbed of the values it was given), write to
 * Supabase or touch Vercel beyond listing variable names.
 *
 * Options:
 *   --owner-id <uuid>             the profile open mode signs in as (or JARRE_OWNER_ID)
 *   --confirm-deployment <name>   the prod deployment's name, as the first run prints it; nothing is written without it
 *   --site-url <origin>           the app's origin (default JARRE_SITE_URL, else https://jarre.vercel.app)
 *   --auth-mode open|google       default open (src/lib/auth-mode.ts)
 *   --target <team:project:ref>   default JARRE_CONVEX_TARGET, else jarre:jarre:prod
 *   --out <folder>                where the export goes (default ~/jarre-cutover/export-<UTC time>)
 *   --from-export <folder>        reuse an export instead of reading Supabase again
 *   --prune                       also delete what Convex has and the export does not. ONLY before
 *                                 the app runs on Convex: afterwards it would delete what was written since
 *   --from <step> | --only <step> start at a step, or run one
 *   --vercel-dir <folder>         a checkout linked to the Vercel project (default: the main worktree)
 *   --skip-vercel-check           do not look at Vercel (its secrets are then yours to have checked)
 *   --allow-dirty                 deploy with uncommitted changes in convex/ or src/
 *   --dry-run                     print what each step would run; calls nothing, online or off
 *
 * Exit codes: 0 done · 1 a step failed · 2 bad usage or a refused target · 3 stopped: something is missing.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const STEPS = ['project', 'env', 'secrets', 'deploy', 'export', 'import', 'verify', 'vercel'];

/** The landing's deployment: the migration never talks to it (same list as scripts/migrate/lib/target.ts). */
export const FORBIDDEN_DEPLOYMENTS = ['accurate-dove-622'];

const DEFAULT_TARGET = 'jarre:jarre:prod';
const DEFAULT_SITE_URL = 'https://jarre.vercel.app';
/** Shortest secret the app accepts (convex/lib/functions.ts, convex/auth.ts, src/lib/voice/session-write-token.ts). */
const SECRET_MIN_LENGTH = 32;
/** What convex.config.ts needs to exist in open mode, where nothing reads it (see the comment there). */
const GOOGLE_PLACEHOLDER = 'unused-in-open-mode';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class Stop extends Error {
  /** @param {number} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Pure parts (scripts/cutover.test.ts)
// ---------------------------------------------------------------------------

/** @param {string[]} argv @param {Record<string, string | undefined>} env */
export function parseArgs(argv, env) {
  const value = (name) => {
    const i = argv.indexOf(name);
    if (i < 0) return undefined;
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Stop(2, `${name} needs a value`);
    return v;
  };
  const flag = (name) => argv.includes(name);
  const known = new Set([
    '--owner-id', '--confirm-deployment', '--site-url', '--auth-mode', '--target', '--out', '--from-export',
    '--prune', '--from', '--only', '--vercel-dir', '--skip-vercel-check', '--allow-dirty', '--dry-run',
  ]);
  for (const a of argv) if (a.startsWith('--') && !known.has(a)) throw new Stop(2, `unknown option ${a}`);

  const ownerId = (value('--owner-id') ?? env.JARRE_OWNER_ID ?? '').trim().toLowerCase();
  if (!UUID.test(ownerId)) throw new Stop(2, '--owner-id <uuid> (or JARRE_OWNER_ID) is required: the id of the owner\'s profile');

  const authMode = value('--auth-mode') ?? 'open';
  if (authMode !== 'open' && authMode !== 'google') throw new Stop(2, '--auth-mode is open or google');

  const siteUrl = (value('--site-url') ?? env.JARRE_SITE_URL ?? DEFAULT_SITE_URL).replace(/\/+$/, '');
  let site;
  try {
    site = new URL(siteUrl);
  } catch {
    throw new Stop(2, `--site-url is not a URL: ${siteUrl}`);
  }
  if (site.protocol !== 'https:' || site.pathname !== '/' || site.search || site.hash) {
    throw new Stop(2, `--site-url must be an https origin with no path: ${siteUrl}`);
  }

  const target = value('--target') ?? env.JARRE_CONVEX_TARGET ?? DEFAULT_TARGET;
  if (!/^[a-z0-9-]+:[a-z0-9-]+:prod$/.test(target)) {
    throw new Stop(2, `--target must be <team>:<project>:prod (the cutover only writes to a production deployment): ${target}`);
  }

  const from = value('--from');
  const only = value('--only');
  for (const step of [from, only]) if (step !== undefined && !STEPS.includes(step)) throw new Stop(2, `unknown step ${step}: ${STEPS.join(', ')}`);
  if (from && only) throw new Stop(2, '--from and --only do not go together');
  const steps = only ? [only] : STEPS.slice(from ? STEPS.indexOf(from) : 0);

  const out = value('--out');
  const fromExport = value('--from-export');
  if (out && fromExport) throw new Stop(2, '--out and --from-export do not go together');

  return {
    ownerId,
    authMode,
    siteUrl,
    target,
    steps,
    out: out ? resolve(out) : undefined,
    fromExport: fromExport ? resolve(fromExport) : undefined,
    confirmDeployment: value('--confirm-deployment'),
    prune: flag('--prune'),
    vercelDir: value('--vercel-dir') ? resolve(value('--vercel-dir')) : undefined,
    skipVercelCheck: flag('--skip-vercel-check'),
    allowDirty: flag('--allow-dirty'),
    dryRun: flag('--dry-run'),
  };
}

/** `https://<name>.convex.cloud` -> name; anything else is refused. */
export function deploymentNameOf(url) {
  const m = /^https:\/\/([a-z0-9-]+)\.convex\.cloud\/?$/.exec(String(url).trim());
  if (!m) throw new Stop(2, `not a Convex cloud deployment URL: ${JSON.stringify(String(url).trim().slice(0, 80))}`);
  if (FORBIDDEN_DEPLOYMENTS.includes(m[1])) throw new Stop(2, `${m[1]} is not Jarre's deployment: refused`);
  return m[1];
}

/**
 * What a deploy key says about itself, without its secret half: `prod:<name>|<secret>`.
 * @param {string | undefined} key
 * @returns {{ type: string, name: string } | null}
 */
export function describeDeployKey(key) {
  const m = /^([a-z]+):([a-z0-9-]+)\|.+$/.exec((key ?? '').trim());
  return m ? { type: m[1], name: m[2] } : null;
}

/** Replace every given secret value in a text. Values shorter than 8 characters are not secrets worth the false hits. */
export function redactor(values) {
  const secrets = [...new Set(values.filter((v) => typeof v === 'string' && v.length >= 8))].sort((a, b) => b.length - a.length);
  return (text) => secrets.reduce((t, s) => t.split(s).join('[redacted]'), String(text));
}

/** Names of the process variables whose values must never reach the terminal. */
export const SECRET_ENV_NAMES = [
  'CONVEX_DEPLOY_KEY', 'CONVEX_ADMIN_KEY', 'SUPABASE_SECRET_KEY', 'SUPABASE_DB_PASSWORD', 'JARRE_SERVICE_KEY',
  'JARRE_OPEN_SIGNIN_SECRET', 'VOICE_SESSION_TOKEN_SECRET', 'DEEPSEEK_API_KEY', 'GEMINI_API_KEY', 'DEEPL_API_KEY',
  'KIMI_API_KEY', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'LEMONSQUEEZY_API_KEY', 'LEMONSQUEEZY_WEBHOOK_SECRET',
  'AUTH_GOOGLE_CLIENT_SECRET', 'VERCEL_TOKEN',
];

/** The secrets of the cutover: where each must be, and who needs it. */
export function requiredSecrets(authMode) {
  const open = authMode === 'open';
  return {
    /** Variables of the Convex production deployment. */
    convex: ['JARRE_SERVICE_KEY', ...(open ? ['JARRE_OPEN_SIGNIN_SECRET'] : ['AUTH_GOOGLE_CLIENT_ID', 'AUTH_GOOGLE_CLIENT_SECRET'])],
    /** Variables of the Vercel project, production. */
    vercel: ['JARRE_SERVICE_KEY', 'VOICE_SESSION_TOKEN_SECRET', ...(open ? ['JARRE_OPEN_SIGNIN_SECRET'] : [])],
    /** In this process, for a step: the step that needs each. */
    process: { CONVEX_DEPLOY_KEY: ['deploy', 'import', 'verify'], NEXT_PUBLIC_SUPABASE_URL: ['export'], SUPABASE_SECRET_KEY: ['export'] },
  };
}

/** The deployment variables that are not secrets, for this run. */
export function plainConvexEnv({ siteUrl, authMode, ownerId }, existingNames) {
  const vars = { SITE_URL: siteUrl, JARRE_AUTH_MODE: authMode, JARRE_OWNER_ID: ownerId };
  // Open mode: Convex still wants the two Google variables to exist (convex.config.ts). Never over a real value.
  if (authMode === 'open') {
    for (const name of ['AUTH_GOOGLE_CLIENT_ID', 'AUTH_GOOGLE_CLIENT_SECRET']) {
      if (!existingNames.includes(name)) vars[name] = GOOGLE_PLACEHOLDER;
    }
  }
  return vars;
}

/** Names from `convex env list --names-only` or `vercel env ls`: the first word of each line that looks like a variable. */
export function parseEnvNames(text) {
  const names = new Set();
  for (const line of String(text).split('\n')) {
    const first = line.trim().split(/\s+/)[0] ?? '';
    if (/^[A-Z][A-Z0-9_]*$/.test(first)) names.add(first);
  }
  return [...names];
}

/**
 * What is missing, by name. `have` holds only names, never values.
 * @returns {string[]} one line per missing secret, empty when all are there
 */
export function missingSecrets({ authMode, steps, convexNames, vercelNames, processEnv }) {
  const need = requiredSecrets(authMode);
  const missing = [];
  for (const name of need.convex) if (!convexNames.includes(name)) missing.push(`${name}: not set in the Convex production deployment`);
  if (vercelNames) for (const name of need.vercel) if (!vercelNames.includes(name)) missing.push(`${name}: not set in Vercel (production)`);
  for (const [name, forSteps] of Object.entries(need.process)) {
    if (!forSteps.some((s) => steps.includes(s))) continue;
    if (!(processEnv[name] ?? '').trim()) missing.push(`${name}: not in this process (pass it with node --env-file=...), needed by ${forSteps.filter((s) => steps.includes(s)).join(', ')}`);
  }
  return missing;
}

/** The environment a child gets: everything but the secrets, plus the ones it is given by name. */
export function childEnv(processEnv, give = []) {
  const env = { ...processEnv };
  for (const name of SECRET_ENV_NAMES) if (!give.includes(name)) delete env[name];
  // The CLI and the importer must target what this script names, not what a stray variable says.
  for (const name of ['CONVEX_DEPLOYMENT', 'CONVEX_URL', 'CONVEX_SELF_HOSTED_URL', 'CONVEX_SELF_HOSTED_ADMIN_KEY', 'NEXT_PUBLIC_CONVEX_URL']) delete env[name];
  return env;
}

/** The lines the last step prints: what changes in Vercel. Names and public values only. */
export function vercelChanges({ prodUrl, authMode, vercelNames }) {
  const need = requiredSecrets(authMode).vercel;
  const state = (name) => (vercelNames ? (vercelNames.includes(name) ? 'already set' : 'MISSING') : 'not checked');
  return [
    'Vercel, project jarre, environment Production:',
    '',
    '  set (public values, safe to paste):',
    `    NEXT_PUBLIC_CONVEX_URL = ${prodUrl}        [${state('NEXT_PUBLIC_CONVEX_URL')}; must hold exactly this value]`,
    `    JARRE_AUTH_MODE        = ${authMode}        [optional: unset means open]`,
    '',
    '  secrets (set by the owner with the runbook commands; same value as in Convex where it is in both):',
    ...need.map((name) => `    ${name.padEnd(28)} [${state(name)}]`),
    '',
    '  keep: DEEPSEEK_API_KEY, GEMINI_API_KEY, DEEPL_API_KEY, ALLOWED_USER_IDS and the JARRE_* caps, as they are.',
    '  only if the Vercel build is to deploy Convex too (build command `npx convex deploy --cmd \'npm run build\'`): CONVEX_DEPLOY_KEY.',
    '  remove in the cleanup, a week after the cutover (not now: the rollback needs them):',
    '    NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, SUPABASE_DB_PASSWORD',
    '',
    '  A variable only reaches the app on the next deployment: redeploy after changing them (the push of the merge does).',
  ];
}

// ---------------------------------------------------------------------------
// Running things
// ---------------------------------------------------------------------------

/**
 * Run a command. Its output is printed line by line, scrubbed; `capture` also returns stdout.
 * @returns {Promise<{ code: number, stdout: string }>}
 */
function run(scrub, cmd, args, { env, cwd = ROOT, input, capture = false, quiet = false } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(cmd, args, { cwd, env, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    let stdout = '';
    const print = (stream, sink) => {
      let rest = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        if (sink) stdout += chunk;
        if (quiet) return;
        const lines = (rest + chunk).split('\n');
        rest = lines.pop() ?? '';
        for (const line of lines) console.log(`    ${scrub(line)}`);
      });
      stream.on('end', () => {
        if (!quiet && rest) console.log(`    ${scrub(rest)}`);
      });
    };
    print(child.stdout, capture);
    print(child.stderr, false);
    child.on('error', fail);
    child.on('close', (code) => done({ code: code ?? 1, stdout }));
    if (input !== undefined) child.stdin.end(input);
  });
}

function show(cmd, args) {
  return [cmd.replace(`${ROOT}/`, ''), ...args].map((a) => (/[\s'"|]/.test(a) ? JSON.stringify(a) : a)).join(' ');
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const scrub = redactor(SECRET_ENV_NAMES.map((name) => process.env[name]));
  const convex = join(ROOT, 'node_modules', '.bin', 'convex');
  const tsx = join(ROOT, 'node_modules', '.bin', 'tsx');
  const selector = ['--deployment', options.target];
  const plain = childEnv(process.env);
  const step = (name, title) => console.log(`\n▸ ${name}: ${title}`);
  const wants = (name) => options.steps.includes(name);
  /** Run or, in a dry run, only print. */
  const act = async (cmd, args, opts = {}) => {
    console.log(`  $ ${show(cmd, args)}`);
    if (options.dryRun) return { code: 0, stdout: '' };
    const result = await run(scrub, cmd, args, opts);
    if (result.code !== 0) throw new Stop(1, `${show(cmd, args.slice(0, 2))} … failed with code ${result.code}`);
    return result;
  };

  console.log(`cutover · target ${options.target} · app ${options.siteUrl} · auth mode ${options.authMode}${options.dryRun ? ' · DRY RUN: nothing is called' : ''}`);
  console.log(`steps: ${options.steps.join(' → ')}`);

  // project: always, every other step depends on what it resolves -------------
  step('project', 'the production deployment');
  let prodUrl = '<the production deployment URL>';
  let prodName = '<name>';
  let convexNames = [];
  if (options.dryRun) {
    console.log(`  $ ${show(convex, ['env', 'get', 'CONVEX_CLOUD_URL', ...selector])}`);
    console.log(`  $ ${show(convex, ['env', 'list', '--names-only', ...selector])}`);
  } else {
    // The first call to a project's production creates it if it does not exist yet (the CLI's own path for --prod).
    const got = await run(scrub, convex, ['env', 'get', 'CONVEX_CLOUD_URL', ...selector], { env: plain, capture: true, quiet: true });
    if (got.code !== 0) {
      throw new Stop(1, `could not reach ${options.target}. Is the CLI logged in (npx convex login)? If the project has no production deployment yet: npx convex deployment create --type prod --default`);
    }
    prodUrl = got.stdout.trim().replace(/\/$/, '');
    prodName = deploymentNameOf(prodUrl);
    console.log(`  production deployment: ${prodName} (${prodUrl})`);
    const listed = await run(scrub, convex, ['env', 'list', '--names-only', ...selector], { env: plain, capture: true, quiet: true });
    if (listed.code !== 0) throw new Stop(1, 'could not list the deployment\'s variables');
    convexNames = parseEnvNames(listed.stdout);
    console.log(`  variables set there: ${convexNames.length ? convexNames.join(', ') : 'none'}`);

    const key = describeDeployKey(process.env.CONVEX_DEPLOY_KEY);
    if (process.env.CONVEX_DEPLOY_KEY && (!key || key.type !== 'prod' || key.name !== prodName)) {
      throw new Stop(2, `CONVEX_DEPLOY_KEY is not a production key of ${prodName}${key ? ` (it is a ${key.type} key of ${key.name})` : ''}: refused`);
    }
    if (options.confirmDeployment !== prodName) {
      throw new Stop(3, `nothing was written. To go on, repeat the command with --confirm-deployment ${prodName}`);
    }
  }

  // env -------------------------------------------------------------------------
  if (wants('env')) {
    step('env', 'the deployment\'s variables that are not secrets');
    const vars = plainConvexEnv(options, convexNames);
    for (const [name, value] of Object.entries(vars)) console.log(`  ${name} = ${value}`);
    const dir = options.dryRun ? '<temp>' : mkdtempSync(join(os.tmpdir(), 'jarre-cutover-'));
    const file = join(dir, 'convex.env');
    try {
      if (!options.dryRun) writeFileSync(file, Object.entries(vars).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
      await act(convex, ['env', 'set', '--from-file', file, '--force', ...selector], { env: plain });
    } finally {
      if (!options.dryRun) rmSync(dir, { recursive: true, force: true });
    }
    convexNames = [...new Set([...convexNames, ...Object.keys(vars)])];
  }

  // secrets: always checked before anything is deployed or imported -------------
  step('secrets', 'by name, never by value');
  let vercelNames = null;
  if (!options.skipVercelCheck) {
    const vercelDir = options.vercelDir ?? (await mainWorktree(scrub));
    console.log(`  $ vercel env ls production   (in ${vercelDir ?? '<a checkout linked to the Vercel project>'})`);
    if (!options.dryRun) {
      if (!vercelDir || !existsSync(join(vercelDir, '.vercel', 'project.json'))) {
        throw new Stop(3, 'no checkout linked to the Vercel project was found: pass --vercel-dir <folder with .vercel/project.json>, or --skip-vercel-check');
      }
      const listed = await run(scrub, 'vercel', ['env', 'ls', 'production'], { env: plain, cwd: vercelDir, capture: true, quiet: true });
      if (listed.code !== 0) throw new Stop(3, 'vercel env ls failed (is the Vercel CLI logged in?): fix it, or pass --skip-vercel-check');
      vercelNames = parseEnvNames(listed.stdout);
    }
  } else {
    console.log('  Vercel not checked (--skip-vercel-check)');
  }
  if (!options.dryRun) {
    const missing = missingSecrets({ authMode: options.authMode, steps: options.steps, convexNames, vercelNames, processEnv: process.env });
    for (const name of ['JARRE_SERVICE_KEY', 'JARRE_OPEN_SIGNIN_SECRET', 'VOICE_SESSION_TOKEN_SECRET']) {
      const local = process.env[name];
      if (local && local.length < SECRET_MIN_LENGTH) missing.push(`${name}: the value in this process is shorter than ${SECRET_MIN_LENGTH} characters`);
    }
    if (missing.length > 0) {
      for (const line of missing) console.log(`  ✖ ${line}`);
      throw new Stop(3, `${missing.length} secret(s) missing. The owner sets them with the commands of the runbook (plan 4.7); then repeat this command.`);
    }
    console.log('  ✔ every secret is where it must be');
  } else {
    const need = requiredSecrets(options.authMode);
    console.log(`  Convex production: ${need.convex.join(', ')}`);
    console.log(`  Vercel production: ${need.vercel.join(', ')}`);
    console.log(`  this process: ${Object.keys(need.process).join(', ')}`);
  }

  // deploy ----------------------------------------------------------------------
  if (wants('deploy')) {
    step('deploy', 'schema and functions');
    if (!options.dryRun && !options.allowDirty) {
      const status = await run(scrub, 'git', ['status', '--porcelain', '--', 'convex', 'src'], { env: plain, capture: true, quiet: true });
      if (status.stdout.trim()) throw new Stop(2, 'convex/ or src/ has uncommitted changes: commit them, or pass --allow-dirty');
    }
    const head = options.dryRun ? '<commit>' : (await run(scrub, 'git', ['rev-parse', '--short', 'HEAD'], { env: plain, capture: true, quiet: true })).stdout.trim();
    await act(convex, ['deploy', '--yes', '--typecheck', 'enable', '--codegen', 'disable', '--message', `cutover ${head}`], {
      env: childEnv(process.env, ['CONVEX_DEPLOY_KEY']),
    });
  }

  // export ----------------------------------------------------------------------
  let folder = options.fromExport;
  if (wants('export')) {
    step('export', 'Supabase, read-only');
    if (folder) {
      console.log(`  reusing ${folder}`);
      if (!options.dryRun && !existsSync(join(folder, 'manifest.json'))) throw new Stop(2, `${folder} has no manifest.json: not an export`);
    } else {
      folder = options.out ?? join(os.homedir(), 'jarre-cutover', `export-${new Date().toISOString().replace(/[:.]/g, '-')}`);
      if (!options.dryRun) mkdirSync(dirname(folder), { recursive: true, mode: 0o700 });
      await act(tsx, ['scripts/migrate/export.ts', '--out', folder], { env: childEnv(process.env, ['SUPABASE_SECRET_KEY']) });
    }
  }
  if (!folder && (wants('import') || wants('verify'))) throw new Stop(2, 'import and verify need the export: pass --from-export <folder>');

  // import ----------------------------------------------------------------------
  if (wants('import')) {
    step('import', 'transform, validate, write');
    await act(tsx, ['scripts/migrate/import.ts', '--from', folder, '--report', join(folder, 'dry-run.md')], { env: plain });
    const write = ['scripts/migrate/import.ts', '--from', folder, '--write', '--url', prodUrl, '--cloud'];
    if (options.prune) write.push('--prune');
    await act(tsx, write, { env: childEnv(process.env, ['CONVEX_DEPLOY_KEY']) });
  }

  // verify ----------------------------------------------------------------------
  if (wants('verify')) {
    step('verify', 'Convex against the export');
    await act(tsx, ['scripts/migrate/verify.ts', '--from', folder, '--url', prodUrl, '--cloud'], { env: childEnv(process.env, ['CONVEX_DEPLOY_KEY']) });
    if (!options.dryRun) {
      // The owner open mode signs in as must be among the imported profiles.
      const owner = await run(scrub, convex, ['run', ...selector, '--inline-query', `(await ctx.db.query("user_profiles").withIndex("by_id_key", (q) => q.eq("id", ${JSON.stringify(options.ownerId)})).unique()) !== null`], { env: plain, capture: true, quiet: true });
      if (owner.code !== 0 || owner.stdout.trim() !== 'true') throw new Stop(1, 'the owner\'s profile (--owner-id) is not in the deployment: open mode would open nothing');
      console.log('  ✔ the owner\'s profile is there');
    }
  }

  // vercel ----------------------------------------------------------------------
  if (wants('vercel')) {
    step('vercel', 'what must change there (nothing was changed)');
    for (const line of vercelChanges({ prodUrl, authMode: options.authMode, vercelNames })) console.log(`  ${line}`);
  }

  console.log(options.dryRun ? '\ndry run: nothing was called.' : '\ndone.');
}

/** The first worktree of this repository: the checkout that is linked to Vercel. */
async function mainWorktree(scrub) {
  const listed = await run(scrub, 'git', ['worktree', 'list', '--porcelain'], { env: childEnv(process.env), capture: true, quiet: true });
  const first = /^worktree (.+)$/m.exec(listed.stdout);
  return first ? first[1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    const scrub = redactor(SECRET_ENV_NAMES.map((name) => process.env[name]));
    console.error(`\n✖ ${scrub(error instanceof Error ? error.message : String(error))}`);
    process.exit(error instanceof Stop ? error.code : 1);
  });
}
