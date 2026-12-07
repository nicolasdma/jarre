/**
 * Verify (plan 4.4): Convex against the export it was imported from.
 *
 *   1. counts     rows per table, the 41 copied tables and the derived ones
 *   2. rows       every stored row equal to its transformed row, field by field.
 *                 The plan allowed count-and-hash for voice_transcripts to
 *                 save reads; a full dump is 7 MB, so all tables get the
 *                 full comparison.
 *   3. refs       every foreign key of plan 1.1 points to a stored row
 *   4. files      one lesson_audio entry per bucket object, with the sha256
 *                 the export measured, on the entry and on the stored bytes;
 *                 every lesson_drills.audio_path has its entry
 *   5. derived    review_stats, usage_daily and voice_daily recomputed from
 *                 the stored base rows equal the stored totals
 *   6. samples    the numbers the owner checks by hand (plan 6.4), from the
 *                 export and from Convex side by side
 *
 * The result lists keys and field names, never row contents.
 */

import { sameValue } from '../../../convex/migrate';
import { dumpAll, type MigrationTarget } from './target';
import { IMPORT_ORDER, type TargetTable } from './tables';
import {
  keyOf,
  missingAudio,
  referenceProblems,
  reviewStats,
  usageDaily,
  voiceDaily,
  type Doc,
  type FileEntry,
  type Transformed,
} from './transform';

export type Check = { name: string; ok: boolean; detail: string };
export type Sample = { user: string; field: string; expected: unknown; stored: unknown };
export type VerifyResult = { ok: boolean; checks: Check[]; samples: Sample[] };

const MAX_LISTED = 5;

function listed(keys: string[]): string {
  const shown = keys.slice(0, MAX_LISTED).map((k) => k.replace(/\u0000/g, '/'));
  return keys.length > MAX_LISTED ? `${shown.join(', ')} … (+${keys.length - MAX_LISTED})` : shown.join(', ');
}

function differingFields(a: Doc, b: Doc): string[] {
  const fields = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...fields].filter((f) => !sameValue(a[f], b[f]));
}

export async function runVerify(options: {
  target: MigrationTarget;
  transformed: Transformed;
  files: FileEntry[];
  /** "Due now" for the samples; fixed so both sides count against the same instant. */
  now?: string;
  log?: (line: string) => void;
}): Promise<VerifyResult> {
  const { target, transformed, files } = options;
  const log = options.log ?? (() => {});
  const now = options.now ?? new Date().toISOString();
  const checks: Check[] = [];
  const stored = {} as Record<TargetTable, Doc[]>;
  for (const table of IMPORT_ORDER) {
    stored[table] = await dumpAll(target, table);
    log(`read ${table}: ${stored[table].length}`);
  }

  // 1 and 2.
  for (const table of IMPORT_ORDER) {
    const expected = transformed.rows[table];
    const have = stored[table];
    checks.push({
      name: `count ${table}`,
      ok: expected.length === have.length,
      detail: `${have.length} stored, ${expected.length} expected`,
    });
    const byKey = new Map(have.map((r) => [keyOf(table, r), r]));
    const missing: string[] = [];
    const changed: string[] = [];
    const changedFields = new Set<string>();
    for (const row of expected) {
      const key = keyOf(table, row);
      const got = byKey.get(key);
      byKey.delete(key);
      if (!got) missing.push(key);
      else if (!sameValue(got, row)) {
        changed.push(key);
        for (const f of differingFields(got, row)) changedFields.add(f);
      }
    }
    const extra = [...byKey.keys()];
    const ok = missing.length === 0 && changed.length === 0 && extra.length === 0;
    const parts = [];
    if (missing.length) parts.push(`missing ${missing.length}: ${listed(missing)}`);
    if (changed.length) parts.push(`different ${changed.length} (${[...changedFields].join(', ')}): ${listed(changed)}`);
    if (extra.length) parts.push(`not in the export ${extra.length}: ${listed(extra)}`);
    checks.push({ name: `rows ${table}`, ok, detail: ok ? `${expected.length} equal` : parts.join('; ') });
  }

  // 3.
  const broken = referenceProblems(stored);
  checks.push({
    name: 'references',
    ok: broken.length === 0,
    detail: broken.length === 0 ? 'every reference points to a stored row' : broken.map((p) => `${p.field}: ${p.message}`).join('; '),
  });

  // 4.
  const audio = await dumpAll(target, 'lesson_audio');
  const audioByPath = new Map(audio.map((a) => [a.path as string, a]));
  const badFiles: string[] = [];
  for (const file of files) {
    const got = audioByPath.get(file.path);
    if (!got || got.sha256 !== file.sha256 || got.stored_sha256 !== file.sha256 || got.stored_bytes !== file.bytes) badFiles.push(file.path);
  }
  const unknownFiles = audio.filter((a) => !files.some((f) => f.path === a.path)).map((a) => a.path as string);
  checks.push({
    name: 'files',
    ok: badFiles.length === 0 && unknownFiles.length === 0 && audio.length === files.length,
    detail:
      badFiles.length === 0 && unknownFiles.length === 0
        ? `${audio.length} entries, every sha256 matches the export`
        : [
            badFiles.length ? `missing or other bytes ${badFiles.length}: ${listed(badFiles)}` : '',
            unknownFiles.length ? `not in the export ${unknownFiles.length}: ${listed(unknownFiles)}` : '',
          ]
            .filter(Boolean)
            .join('; '),
  });
  const orphanDrills = missingAudio(stored.lesson_drills, audioByPath.keys());
  checks.push({
    name: 'drill audio',
    ok: orphanDrills.length === 0,
    detail:
      orphanDrills.length === 0
        ? `${stored.lesson_drills.filter((d) => typeof d.audio_path === 'string').length} audio paths, each with its entry`
        : `${orphanDrills.length} audio paths without an entry: ${listed(orphanDrills)}`,
  });

  // 5.
  const derived: [TargetTable, Doc[]][] = [
    ['review_stats', reviewStats(stored.review_schedule)],
    ['usage_daily', usageDaily(stored.token_usage)],
    ['voice_daily', voiceDaily(stored.voice_sessions)],
  ];
  for (const [table, recomputed] of derived) {
    const have = new Map(stored[table].map((r) => [keyOf(table, r), r]));
    const off = recomputed.filter((r) => !sameValue(have.get(keyOf(table, r)), r)).map((r) => keyOf(table, r));
    const ok = off.length === 0 && recomputed.length === stored[table].length;
    checks.push({
      name: `derived ${table}`,
      ok,
      detail: ok ? `${recomputed.length} rows recomputed, all equal` : `${off.length} differ, ${recomputed.length} recomputed vs ${stored[table].length} stored: ${listed(off)}`,
    });
  }

  // 6.
  const samples = ownerSamples(transformed.rows, stored, now);
  return { ok: checks.every((c) => c.ok), checks, samples };
}

/** Per user: what the header shows, what /review counts, the last voice session (plan 4.4.6, 6.4). */
export function ownerSamples(expected: Record<TargetTable, Doc[]>, stored: Record<TargetTable, Doc[]>, now: string): Sample[] {
  const samples: Sample[] = [];
  const side = (rows: Record<TargetTable, Doc[]>, user: string) => {
    const profile = rows.user_profiles.find((p) => p.id === user);
    const schedule = rows.review_schedule.filter((r) => r.user_id === user);
    const sessions = rows.voice_sessions.filter((s) => s.user_id === user).sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)));
    const last = sessions[0];
    const lesson = rows.learn_progress.filter((l) => l.user_id === user).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0];
    return {
      streak_days: profile?.streak_days,
      longest_streak: profile?.longest_streak,
      total_xp: profile?.total_xp,
      email_set: profile ? profile.email !== null : undefined,
      review_rows: schedule.length,
      due_now: schedule.filter((r) => String(r.next_review_at) <= now).length,
      last_lesson_completed_sections: lesson ? (lesson.completed_sections as unknown[]).length : null,
      last_voice_session_started: last?.started_at ?? null,
      last_voice_session_lines: last ? rows.voice_transcripts.filter((t) => t.session_id === last.id).length : null,
    };
  };
  for (const profile of expected.user_profiles) {
    const user = String(profile.id);
    const a = side(expected, user);
    const b = side(stored, user);
    for (const field of Object.keys(a) as (keyof typeof a)[]) {
      samples.push({ user: user.slice(0, 8), field, expected: a[field], stored: b[field] });
    }
  }
  return samples;
}
