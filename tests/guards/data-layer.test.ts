/**
 * Guards over the repository (plan 6.2). They read the source: no backend.
 *
 * 1. Only src/data/, src/auth/, convex/ and the Convex tests import the
 *    backend SDK or its generated code. Everything else receives a DataAccess.
 * 2. Nobody writes a row interface by hand: a stored row is `Row<'table'>`
 *    from src/data/types.ts, derived from the schema.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const SCANNED_DIRS = ['src', 'scripts', 'convex', 'tests', 'e2e'];
const SKIPPED_DIRS = new Set(['node_modules', '.next', '_generated', '.convex']);

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(path, found);
    else if (/\.(ts|tsx|mts|mjs|js)$/.test(entry.name)) found.push(path);
  }
  return found;
}

const files = SCANNED_DIRS.flatMap((dir) => {
  try {
    return sourceFiles(join(ROOT, dir));
  } catch {
    return [];
  }
}).map((path) => ({ path: relative(ROOT, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }));

/** Where the backend SDK may be imported. */
const SDK_ALLOWED = [/^convex\//, /^src\/data\//, /^src\/auth\//, /^tests\/convex\//, /^tests\/guards\//, /^scripts\/migrate\//];

/** An import (static, dynamic or require) of the Convex SDK, its helpers or its generated code. */
const SDK_IMPORT = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"](?:convex(?:\/[^'"]*)?|convex-helpers(?:\/[^'"]*)?|convex-test|@convex-dev\/[^'"]*|[^'"]*convex\/_generated\/[^'"]*)['"]/;

describe('the backend SDK stays behind the data layer', () => {
  it('scans the repository', () => {
    expect(files.length).toBeGreaterThan(300);
  });

  it('no file outside src/data, src/auth and convex imports Convex', () => {
    const offenders = files
      .filter(({ path }) => !SDK_ALLOWED.some((allowed) => allowed.test(path)))
      .filter(({ text }) => SDK_IMPORT.test(text))
      .map(({ path }) => path);
    expect(offenders).toEqual([]);
  });

  it('the rule catches what it is meant to catch', () => {
    for (const line of [
      "import { ConvexHttpClient } from 'convex/browser';",
      'import { useQuery } from "convex/react";',
      "import { api } from '../../convex/_generated/api';",
      "const { v } = await import('convex/values');",
      "import { getAuthUserId } from '@convex-dev/auth/server';",
    ]) {
      expect(SDK_IMPORT.test(line), line).toBe(true);
    }
    for (const line of [
      "import { dataForUser } from '@/data';",
      "import { accountAdapter } from './convex/account';",
      "import type { Row } from '@/data/types';",
    ]) {
      expect(SDK_IMPORT.test(line), line).toBe(false);
    }
  });
});

describe('row types come from the schema', () => {
  it('no hand-written `interface …Row` or `type …Row =` outside src/data/types.ts', () => {
    const ROW_TYPE = /^\s*(?:export\s+)?(?:interface\s+\w*Row\b|type\s+\w*Row\s*=)/m;
    const offenders = files
      .filter(({ path }) => path !== 'src/data/types.ts' && path !== 'convex/lib/rows.ts')
      .filter(({ path }) => /^(src|convex|scripts)\//.test(path))
      .filter(({ text }) => ROW_TYPE.test(text))
      .map(({ path }) => path);
    // What existed before the migration, each in a file some front converts
    // (plan 5.3). A front that removes one does not edit this list: the test
    // only fails on a file that is not in it, which is a new hand-written row.
    expect(offenders.filter((path) => !KNOWN_ROW_TYPES.includes(path))).toEqual([]);
  });
});

const KNOWN_ROW_TYPES: string[] = [
  'src/app/api/voice/session/context/route.ts',
  'src/app/library/page.tsx',
  'src/lib/curriculum/template.ts',
  'src/lib/feed/feed-graph.ts',
  'src/lib/fsrs.ts',
  'src/lib/lessons/drills.ts',
  'src/lib/lessons/lesson-content.ts',
  'src/lib/pipeline/orchestrator.ts',
  'src/lib/pipeline/sync-user-resource.ts',
  'src/lib/review/apply-schedule.ts',
  'src/lib/review/map-review-cards.ts',
  'src/lib/translation/translate-service.ts',
  'src/lib/tutor/evidence.ts',
  'src/lib/voice/transcript-store.ts',
];
