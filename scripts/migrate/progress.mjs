#!/usr/bin/env node
/**
 * How much of the move from Supabase to Convex is left (plan 5.1): counts the
 * `.from(` and `.rpc(` calls that remain in src/ and scripts/, per front
 * (plan 5.3). Started at 370; the cutover requires 0.
 *
 *   node scripts/migrate/progress.mjs            the table
 *   node scripts/migrate/progress.mjs --files    plus every file with its count
 *   node scripts/migrate/progress.mjs --front C  only that front's files
 *   node scripts/migrate/progress.mjs --json     the same as data
 *   node scripts/migrate/progress.mjs --check    exit 1 unless nothing is left
 *
 * Test files do not count: they mock the client. A file that no front lists
 * shows under "?": it needs an owner before the cutover.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The files of each front (plan 5.3). First match wins: specific paths go before their folder. */
const FRONTS = [
  ['E', 'Voz y memoria del tutor', [
    'src/app/api/voice/', 'src/app/api/evaluate/voice-score/', 'src/app/api/evaluate/voice-practice-score/',
    'src/app/api/evaluate/voice-teach-score/', 'src/lib/voice/', 'src/lib/learner-memory.ts', 'src/lib/tutor/',
  ]],
  ['A', 'Contenido y lecciones', [
    'src/lib/lessons/', 'src/lib/translation/', 'src/lib/curriculum/', 'src/lib/practice/', 'src/app/api/concepts/',
    'src/app/api/curriculum/', 'src/app/api/interview/', 'src/app/api/practice/',
    'src/app/learn/[resourceId]/feed/', 'src/app/learn/[resourceId]/questions/',
  ]],
  ['B', 'Carga de contenido y audio', [
    'scripts/seed-lesson.ts', 'scripts/seed-concept-cards.ts', 'scripts/seed-unlocked-concepts.ts',
    'scripts/check-concepts.ts', 'scripts/check-mastery.ts', 'scripts/audit-curriculum.ts',
    'scripts/export-curriculum-template.ts', 'scripts/measure-tutor-instruction.ts', 'scripts/probe-voice-tutor.ts',
    'src/app/api/feed/',
  ]],
  ['C', 'Repaso', ['src/app/api/review/', 'src/lib/review/', 'src/app/review/', 'src/components/header.tsx']],
  ['D', 'Evaluaciones y progreso', [
    'src/app/api/evaluate/', 'src/lib/evaluate/', 'src/app/evaluation/', 'src/app/api/exercises/', 'src/app/api/learn/',
    'src/app/api/projects/', 'src/app/api/engagement/', 'src/app/api/quiz/', 'src/app/api/self-explanation/',
    'src/app/learn/[resourceId]/page.tsx',
  ]],
  ['F', 'Recursos propios, pipeline e insights', [
    'src/app/api/resources/', 'src/app/api/pipeline/', 'src/app/api/insights/', 'src/lib/pipeline/', 'src/lib/ingest/',
    'src/lib/insights/', 'src/app/resources/', 'scripts/run-pipeline-resource.ts', 'scripts/tmp-run-pdf-pipeline.ts',
  ]],
  ['G', 'Notas y anotaciones', ['src/app/api/annotations/', 'src/app/api/notes/', 'src/app/resource/']],
  ['H', 'Cuenta, uso, pagos y pantallas', [
    'src/app/api/billing/', 'src/app/api/webhooks/', 'src/lib/billing/', 'src/app/api/user/', 'src/lib/api/rate-limit.ts',
    'src/app/api/byok/', 'src/app/api/playground/', 'src/app/api/proxy-pdf/', 'src/app/profile/', 'src/app/library/',
    'src/app/mi-sistema/', 'src/lib/xp.ts', 'src/lib/db/',
  ]],
];

const SKIP_DIRS = new Set(['node_modules', '__tests__', 'migrate']);

function walk(dir, found = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, found);
    else if (/\.(ts|tsx|mts|mjs)$/.test(entry.name) && !/\.test\./.test(entry.name)) found.push(path);
  }
  return found;
}

function frontOf(file) {
  for (const [front, , paths] of FRONTS) {
    if (paths.some((p) => (p.endsWith('/') ? file.startsWith(p) : file === p))) return front;
  }
  return '?';
}

const files = [];
for (const dir of ['src', 'scripts']) {
  for (const path of walk(join(ROOT, dir))) {
    const file = relative(ROOT, path).split(sep).join('/');
    const text = readFileSync(path, 'utf8');
    const from = (text.match(/\.from\(\s*(?:TABLES\.\w+|['"`][a-z_]+['"`])\s*\)/g) ?? []).length;
    const rpc = (text.match(/\.rpc\(/g) ?? []).length;
    if (from + rpc > 0) files.push({ file, front: frontOf(file), from, rpc });
  }
}

const args = process.argv.slice(2);
const only = args.includes('--front') ? args[args.indexOf('--front') + 1]?.toUpperCase() : null;
const shown = only ? files.filter((f) => f.front === only) : files;
const total = shown.reduce((sum, f) => sum + f.from + f.rpc, 0);

const fronts = [...FRONTS.map(([front, name]) => ({ front, name })), { front: '?', name: 'Sin frente' }]
  .map(({ front, name }) => {
    const mine = shown.filter((f) => f.front === front);
    return { front, name, files: mine.length, queries: mine.reduce((sum, f) => sum + f.from + f.rpc, 0) };
  })
  .filter((row) => (only ? row.front === only : row.front !== '?' || row.files > 0));

if (args.includes('--json')) {
  console.log(JSON.stringify({ total, fronts, files: shown }, null, 2));
} else {
  console.log('Frente  Archivos  Consultas  Dominio');
  for (const row of fronts.sort((a, b) => a.front.localeCompare(b.front))) {
    console.log(`${row.front.padEnd(6)}  ${String(row.files).padStart(8)}  ${String(row.queries).padStart(9)}  ${row.name}`);
  }
  console.log(`\nQuedan ${total} consultas a Supabase en ${shown.length} archivos (empezó en 370; el corte exige 0).`);
  if (args.includes('--files') || only) {
    console.log('');
    for (const f of [...shown].sort((a, b) => a.front.localeCompare(b.front) || a.file.localeCompare(b.file))) {
      console.log(`${f.front}  ${String(f.from + f.rpc).padStart(3)}  ${f.file}`);
    }
  }
}

if (args.includes('--check') && total > 0) process.exit(1);
