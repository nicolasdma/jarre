#!/usr/bin/env tsx
/**
 * Import an export folder into Convex (plan 4.2).
 *
 *   tsx scripts/migrate/import.ts --from <folder>                 dry-run (the default): transform, validate, report
 *   tsx scripts/migrate/import.ts --from <folder> --write --url <deployment URL> [--only t1,t2] [--prune] [--cloud]
 *
 * The dry-run touches no network: it reads the folder, transforms every row,
 * checks it against the schema and Convex's limits and prints rows, sizes,
 * batches and problems (`--report <file.md>` also writes them, no row contents).
 *
 * A write needs `--write`, a `--url` and the deployment's admin key in the
 * environment: CONVEX_DEPLOY_KEY in the cloud, CONVEX_ADMIN_KEY for the local
 * backend (convex/migrate.ts is internal; the service key cannot call it).
 * A URL that is not on this machine also needs `--cloud`, so a rehearsal can
 * never land in the cloud by a typo. The landing's deployment is refused.
 * Writing is idempotent and resumable: run it again and only what changed is
 * written. `--prune` also deletes what Convex has and the export does not.
 * `--only` takes table names, and `lesson_audio` for the files.
 */

import { writeFileSync } from 'node:fs';
import { readExport } from './lib/exportStore';
import { runImport } from './lib/importer';
import { dryRunReport, formatReport } from './lib/report';
import { adminKeyFromEnv, HttpTarget, isLocalUrl } from './lib/target';
import { IMPORT_ORDER } from './lib/tables';
import { transformAll } from './lib/transform';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(name);

const from = arg('--from');
if (!from) {
  console.error('usage: import.ts --from <folder> [--report <file.md>] [--write --url <url> [--cloud] [--only a,b] [--prune]]');
  process.exit(2);
}

const only = arg('--only') ? new Set(arg('--only')!.split(',')) : undefined;
for (const name of only ?? []) {
  if (name !== 'lesson_audio' && !(IMPORT_ORDER as readonly string[]).includes(name)) {
    console.error(`--only: unknown table ${name}`);
    process.exit(2);
  }
}

async function main() {
  const started = Date.now();
  const { snapshot } = readExport(from!);
  const transformed = transformAll(snapshot);
  const report = dryRunReport(snapshot, transformed);
  const errors = transformed.problems.filter((p) => p.level === 'error').length;
  console.log(formatReport(report));
  console.log(`\ntransform: ${Date.now() - started} ms, ${errors} errors, ${transformed.problems.length - errors} warnings`);
  const reportPath = arg('--report');
  if (reportPath) writeFileSync(reportPath, `${formatReport(report)}\n`);

  if (!flag('--write')) {
    console.log('dry-run: nothing written (add --write --url <url> to import)');
    process.exit(errors > 0 ? 1 : 0);
  }
  const url = arg('--url');
  const adminKey = adminKeyFromEnv();
  if (!url || !adminKey) {
    console.error('--write needs --url <deployment URL> and CONVEX_DEPLOY_KEY (cloud) or CONVEX_ADMIN_KEY (local backend) in the environment');
    process.exit(2);
  }
  if (!isLocalUrl(url) && !flag('--cloud')) {
    console.error(`${url} is not a local deployment: add --cloud to write to it`);
    process.exit(2);
  }
  if (errors > 0) {
    console.error('refusing to write: the dry-run found errors');
    process.exit(1);
  }
  const { readFile } = readExport(from!);
  const writeStarted = Date.now();
  const result = await runImport({
    target: new HttpTarget(url, adminKey),
    transformed,
    files: snapshot.files,
    readFile,
    only,
    prune: flag('--prune'),
    log: (line) => console.log(line),
  });
  const totals = result.tables.reduce(
    (s, t) => ({ inserted: s.inserted + t.inserted, replaced: s.replaced + t.replaced, unchanged: s.unchanged + t.unchanged, deleted: s.deleted + t.deleted }),
    { inserted: 0, replaced: 0, unchanged: 0, deleted: 0 },
  );
  console.log(`\nimported in ${Date.now() - writeStarted} ms: ${JSON.stringify(totals)}${result.files ? `, files ${JSON.stringify(result.files)}` : ''}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
