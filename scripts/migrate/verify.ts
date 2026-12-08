#!/usr/bin/env tsx
/**
 * Compare a Convex deployment against the export it was imported from
 * (plan 4.4). Read-only on Convex. Exits 1 if any check fails.
 *
 *   tsx scripts/migrate/verify.ts --from <folder> --url <deployment URL> [--cloud]
 *
 * Needs the deployment's admin key in the environment: CONVEX_DEPLOY_KEY in
 * the cloud, CONVEX_ADMIN_KEY for the local backend. Prints each check and the
 * samples the owner looks at (header numbers, cards due, last voice session),
 * export and Convex side by side; never row contents.
 */

import { readExport } from './lib/exportStore';
import { adminKeyFromEnv, HttpTarget, isLocalUrl } from './lib/target';
import { transformAll } from './lib/transform';
import { runVerify } from './lib/verifier';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const from = arg('--from');
const url = arg('--url');
const adminKey = adminKeyFromEnv();
if (!from || !url || !adminKey) {
  console.error('usage: verify.ts --from <folder> --url <deployment URL> [--cloud]   (CONVEX_DEPLOY_KEY or CONVEX_ADMIN_KEY in the environment)');
  process.exit(2);
}
if (!isLocalUrl(url) && !process.argv.includes('--cloud')) {
  console.error(`${url} is not a local deployment: add --cloud to read it`);
  process.exit(2);
}

async function main() {
  const started = Date.now();
  const { snapshot } = readExport(from!);
  const transformed = transformAll(snapshot);
  const result = await runVerify({ target: new HttpTarget(url!, adminKey!), transformed, files: snapshot.files });
  for (const check of result.checks) console.log(`${check.ok ? 'ok  ' : 'FAIL'} ${check.name}: ${check.detail}`);
  console.log('\nsamples (export → convex):');
  for (const s of result.samples) {
    const same = JSON.stringify(s.expected) === JSON.stringify(s.stored);
    console.log(`${same ? '  ' : '≠ '}${s.user} ${s.field}: ${JSON.stringify(s.expected)} → ${JSON.stringify(s.stored)}`);
  }
  const failed = result.checks.filter((c) => !c.ok).length;
  console.log(`\n${failed === 0 ? 'verify: all checks pass' : `verify: ${failed} checks failed`} (${Date.now() - started} ms)`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
