/**
 * From the Postgres rows of an export to the Convex documents of the import
 * (plan 4.2, "Transformar"). Pure: no files, no network, so the dry-run, the
 * import and verify all compute the same rows from the same export.
 *
 * - Column values: timestamptz to `toISOString()`, date to YYYY-MM-DD, bigint
 *   to a number; nullable columns keep their `null` (the schema's `nullable`).
 * - The six shape changes of plan 3.6: `resources` and `user_resources` split
 *   into a row and a body; `stage_outputs` never imported; `resource_id` on
 *   quizzes and video segments; `content_version = 1` and the section and
 *   drill counts of each resource; `review_stats`,
 *   `usage_daily` and `voice_daily` computed from the rows they total.
 * - Users (plan 3.3): every profile gets its lower-cased sign-in email from
 *   auth.users; an auth user without a profile gets the one `handle_new_user`
 *   would have made.
 * - Pipeline jobs still `processing` become `failed` (plan 4.2).
 *
 * Every document is checked against its table's validator and Convex's value
 * limits, and every foreign key against the rows it points to. Nothing is
 * thrown: what does not fit comes back as a problem with table, key and field.
 */

import { MIGRATION_KEYS } from '../../../convex/migrate';
import schema from '../../../convex/schema';
import { jsonBytes, schemaProblem, valueProblems, WARN_BYTES, MAX_DOCUMENT_BYTES } from './convexValues';
import {
  IMPORT_ORDER,
  INTERRUPTED_JOB_ERROR,
  REFERENCES,
  SOURCE_TABLE_NAMES,
  SOURCE_TABLES,
  USER_TABLES,
  type SourceTable,
  type TargetTable,
} from './tables';

export type SourceRecord = Record<string, unknown>;
export type Doc = Record<string, unknown>;

/** What the export keeps of an auth.users row: no hashes, no tokens, no metadata but the display name. */
export type AuthUser = {
  id: string;
  email: string | null;
  email_confirmed_at: string | null;
  created_at: string;
  providers: string[];
  /** raw_user_meta_data.display_name, the only metadata handle_new_user read. */
  display_name: string | null;
};

/** One object of the lesson-audio bucket. */
export type FileEntry = {
  path: string;
  bytes: number;
  sha256: string;
  content_type: string;
  created_at: string;
};

export type ExportSnapshot = {
  exportedAt: string;
  tables: Record<SourceTable, SourceRecord[]>;
  authUsers: AuthUser[];
  files: FileEntry[];
};

export type Problem = {
  level: 'error' | 'warning';
  table: string;
  key?: string;
  field?: string;
  message: string;
};

export type Transformed = {
  rows: Record<TargetTable, Doc[]>;
  problems: Problem[];
  /** Counts of what the transform changed on purpose, for the report. */
  notes: Record<string, number>;
};

/** The key a row is found by in Convex, as one string. */
export function keyOf(table: keyof typeof MIGRATION_KEYS, row: Doc): string {
  return MIGRATION_KEYS[table].fields.map((f) => String(row[f])).join('\u0000');
}

export function keyFields(table: keyof typeof MIGRATION_KEYS, row: Doc): Doc {
  return Object.fromEntries(MIGRATION_KEYS[table].fields.map((f) => [f, row[f]]));
}

/** The fields the schema declares for a table. */
export function schemaFields(table: TargetTable): string[] {
  return Object.keys((schema.tables[table].validator as unknown as { fields: Record<string, unknown> }).fields);
}

/** Columns that leave their row for another table, or that the transform adds. */
const MOVED_OUT: Partial<Record<SourceTable, readonly string[]>> = {
  resources: ['interview', 'activate_data'],
  user_resources: ['raw_content'],
};
const ADDED: Partial<Record<SourceTable, readonly string[]>> = {
  resources: ['content_version', 'section_count', 'drill_count'],
  concepts: ['created_by'],
  inline_quizzes: ['resource_id'],
  video_segments: ['resource_id'],
  user_profiles: ['email'],
};
/** Columns that may come in the export and are dropped without being moved anywhere. */
const DROPPED: Partial<Record<SourceTable, readonly string[]>> = {
  pipeline_jobs: ['stage_outputs'],
};

function toIso(value: unknown): string | null | Error {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' && typeof value !== 'number') return new Error(`not a timestamp: ${typeof value}`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return new Error('not a timestamp');
  return date.toISOString();
}

/**
 * A timestamptz as text that sorts by the microsecond: UTC seconds plus the
 * six fraction digits Postgres had. toISOString keeps milliseconds only.
 */
function microsecondKey(value: unknown): string {
  const iso = toIso(value);
  if (typeof iso !== 'string') return '';
  const fraction = (/\.(\d+)/.exec(String(value))?.[1] ?? '').padEnd(6, '0').slice(0, 6);
  return `${iso.slice(0, 19)}.${fraction}`;
}

/**
 * The order rows are inserted in, before their key. Convex breaks a tie
 * between equal index values by `_creationTime`, that is by insertion order.
 * voice_transcripts is read in `timestamp` order, and 327 of its rows (61
 * sessions, measured 2026-12-07) share a millisecond with another row of the
 * same session: inserting them in microsecond order keeps the order they had.
 */
function insertOrder(table: TargetTable, doc: Doc, sourceTime: Map<string, string>): string {
  if (table !== 'voice_transcripts') return '';
  return `${doc.session_id}\u0000${sourceTime.get(String(doc.id)) ?? ''}`;
}

/** Postgres timestamptz carries microseconds; toISOString keeps milliseconds. */
function losesPrecision(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const fraction = /\.(\d+)/.exec(value)?.[1];
  return !!fraction && fraction.length > 3 && /[1-9]/.test(fraction.slice(3));
}

function emptyRows(): Record<TargetTable, Doc[]> {
  return Object.fromEntries(IMPORT_ORDER.map((t) => [t, []])) as unknown as Record<TargetTable, Doc[]>;
}

export function transformAll(snapshot: ExportSnapshot): Transformed {
  const problems: Problem[] = [];
  const notes: Record<string, number> = {};
  const note = (name: string, by = 1) => (notes[name] = (notes[name] ?? 0) + by);
  const rows = emptyRows();

  // 1. Column values, table by table.
  const converted = {} as Record<SourceTable, Doc[]>;
  const sourceTime = new Map<string, string>();
  for (const t of snapshot.tables.voice_transcripts ?? []) sourceTime.set(String(t.id), microsecondKey(t.timestamp));
  for (const table of SOURCE_TABLE_NAMES) {
    const spec = SOURCE_TABLES[table] as (typeof SOURCE_TABLES)[SourceTable] & {
      timestamps?: readonly string[];
      dates?: readonly string[];
      bigints?: readonly string[];
    };
    const allowed = new Set([...schemaFields(table), ...(MOVED_OUT[table] ?? []), ...(DROPPED[table] ?? [])]);
    const required = schemaFields(table).filter((f) => !(ADDED[table] ?? []).includes(f));
    const out: Doc[] = [];
    for (const source of snapshot.tables[table] ?? []) {
      const key = spec.pk.map((c) => String(source[c])).join('/');
      const row: Doc = { ...source };
      for (const column of Object.keys(row)) {
        if (!allowed.has(column)) problems.push({ level: 'error', table, key, field: column, message: 'column the schema does not have' });
      }
      for (const column of required) {
        if (!(column in row)) problems.push({ level: 'error', table, key, field: column, message: 'column missing from the export' });
      }
      for (const column of spec.timestamps ?? []) {
        if (!(column in row)) continue;
        if (losesPrecision(row[column])) note('timestamps truncated to milliseconds');
        const iso = toIso(row[column]);
        if (iso instanceof Error) problems.push({ level: 'error', table, key, field: column, message: iso.message });
        else row[column] = iso;
      }
      for (const column of spec.dates ?? []) {
        const value = row[column];
        if (value !== null && value !== undefined && !(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value))) {
          problems.push({ level: 'error', table, key, field: column, message: 'not a YYYY-MM-DD date' });
        }
      }
      for (const column of spec.bigints ?? []) {
        const value = row[column];
        if (value === null || value === undefined) continue;
        const n = typeof value === 'string' ? Number(value) : value;
        if (typeof n !== 'number' || !Number.isSafeInteger(n)) {
          problems.push({ level: 'error', table, key, field: column, message: 'bigint outside the safe integer range' });
        } else row[column] = n;
      }
      for (const column of DROPPED[table] ?? []) {
        if (column in row) {
          if (row[column] !== null) note(`${table}.${column} dropped`);
          delete row[column];
        }
      }
      out.push(row);
    }
    converted[table] = out;
  }

  // 2. The shape changes.
  const partsOf = (table: 'resource_sections' | 'lesson_drills') => {
    const counts = new Map<unknown, number>();
    for (const part of converted[table] ?? []) counts.set(part.resource_id, (counts.get(part.resource_id) ?? 0) + 1);
    return counts;
  };
  const sectionCounts = partsOf('resource_sections');
  const drillCounts = partsOf('lesson_drills');
  for (const row of converted.resources) {
    rows.resource_bodies.push({
      resource_id: row.id,
      interview: row.interview ?? null,
      activate_data: row.activate_data ?? null,
    });
    delete row.interview;
    delete row.activate_data;
    row.content_version = 1;
    row.section_count = sectionCounts.get(row.id) ?? 0;
    row.drill_count = drillCounts.get(row.id) ?? 0;
    rows.resources.push(row);
  }
  for (const row of converted.user_resources) {
    rows.user_resource_bodies.push({ user_resource_id: row.id, raw_content: row.raw_content ?? null });
    delete row.raw_content;
    rows.user_resources.push(row);
  }
  conceptOwners(converted, note);
  const sectionResource = new Map(converted.resource_sections.map((s) => [s.id as string, s.resource_id as string]));
  for (const table of ['inline_quizzes', 'video_segments'] as const) {
    for (const row of converted[table]) {
      const resource = sectionResource.get(row.section_id as string);
      if (resource === undefined) {
        problems.push({ level: 'error', table, key: String(row.id), field: 'section_id', message: 'section not in the export: no resource_id' });
      }
      row.resource_id = resource ?? null;
      rows[table].push(row);
    }
  }
  for (const row of converted.pipeline_jobs) {
    if (row.status === 'processing') {
      row.status = 'failed';
      row.error = INTERRUPTED_JOB_ERROR;
      row.failed_stage = row.failed_stage ?? row.current_stage ?? null;
      note('pipeline_jobs processing → failed');
    }
    rows.pipeline_jobs.push(row);
  }

  // 3. Users.
  const authById = new Map(snapshot.authUsers.map((u) => [u.id, u]));
  for (const row of converted.user_profiles) {
    const auth = authById.get(row.id as string);
    row.email = auth?.email ? auth.email.trim().toLowerCase() : null;
    if (!auth) problems.push({ level: 'warning', table: 'user_profiles', key: String(row.id), message: 'profile without an auth user: nobody can sign in to it' });
    else if (!auth.email) problems.push({ level: 'error', table: 'user_profiles', key: String(row.id), field: 'email', message: 'auth user without email: cannot sign in with Google' });
    rows.user_profiles.push(row);
  }
  const withProfile = new Set(converted.user_profiles.map((p) => p.id as string));
  for (const auth of snapshot.authUsers) {
    if (withProfile.has(auth.id)) continue;
    rows.user_profiles.push(newProfile(auth));
    note('user_profiles created for an auth user without one');
    if (!auth.email) problems.push({ level: 'error', table: 'user_profiles', key: auth.id, field: 'email', message: 'auth user without email: cannot sign in with Google' });
  }
  const emails = new Map<string, number>();
  for (const p of rows.user_profiles) if (p.email) emails.set(p.email as string, (emails.get(p.email as string) ?? 0) + 1);
  for (const [email, n] of emails) {
    if (n > 1) problems.push({ level: 'error', table: 'user_profiles', field: 'email', message: `${n} profiles share one email (${email.replace(/^[^@]*/, '…')})` });
  }

  // 4. Everything else is a copy.
  const special = new Set<SourceTable>(['resources', 'user_resources', 'inline_quizzes', 'video_segments', 'pipeline_jobs', 'user_profiles']);
  for (const table of SOURCE_TABLE_NAMES) {
    if (!special.has(table)) rows[table].push(...converted[table]);
  }

  // 5. Stored totals (plan 3.6.6), computed the way convex/model/review.ts and usage.ts keep them.
  rows.review_stats.push(...reviewStats(rows.review_schedule, problems));
  rows.usage_daily.push(...usageDaily(rows.token_usage));
  rows.voice_daily.push(...voiceDaily(rows.voice_sessions));

  // 6. Each document against the schema and Convex's limits; keys unique.
  for (const table of IMPORT_ORDER) {
    const keyed = rows[table].map((doc) => [keyOf(table, doc), doc, insertOrder(table, doc, sourceTime)] as const);
    keyed.sort((a, b) => (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    rows[table] = keyed.map(([, doc]) => doc);
    const seen = new Set<string>();
    for (const [key, doc] of keyed) {
      if (seen.has(key)) problems.push({ level: 'error', table, key, message: 'two rows with the same key' });
      seen.add(key);
      problems.push(...documentProblems(table, doc, key));
    }
  }

  // 7. References.
  problems.push(...referenceProblems(rows));
  return { rows, problems, notes };
}

/** The profile the Postgres trigger handle_new_user made, with the column defaults; dated by the auth user. */
function newProfile(auth: AuthUser): Doc {
  const created = toIso(auth.created_at);
  const at = typeof created === 'string' ? created : new Date(0).toISOString();
  return {
    id: auth.id,
    display_name: auth.display_name ?? 'User',
    current_phase: '1',
    total_evaluations: 0,
    streak_days: 0,
    last_active_at: null,
    created_at: at,
    updated_at: at,
    language: 'es',
    total_xp: 0,
    xp_level: 1,
    daily_xp_earned: 0,
    daily_xp_date: at.slice(0, 10),
    daily_xp_target: 50,
    longest_streak: 0,
    stripe_customer_id: null,
    subscription_status: 'free',
    lemonsqueezy_customer_id: null,
    lemonsqueezy_subscription_id: null,
    email: auth.email ? auth.email.trim().toLowerCase() : null,
  };
}

export function reviewStats(schedule: Doc[], problems: Problem[] = []): Doc[] {
  const byUser = new Map<string, { total: number; cards: number; questions: number; updated_at: string }>();
  for (const row of schedule) {
    const user = row.user_id as string;
    const s = byUser.get(user) ?? { total: 0, cards: 0, questions: 0, updated_at: '' };
    s.total++;
    if (row.card_id !== null && row.card_id !== undefined) s.cards++;
    else if (row.question_id !== null && row.question_id !== undefined) s.questions++;
    if ((row.updated_at as string) > s.updated_at) s.updated_at = row.updated_at as string;
    byUser.set(user, s);
  }
  return [...byUser].map(([user_id, s]) => {
    if (s.total !== s.cards + s.questions) {
      problems.push({ level: 'warning', table: 'review_stats', key: user_id, message: `${s.total - s.cards - s.questions} schedule rows with neither card_id nor question_id` });
    }
    return { user_id, ...s };
  });
}

export function usageDaily(tokenUsage: Doc[]): Doc[] {
  const totals = new Map<string, Doc>();
  for (const row of tokenUsage) {
    if ((row.tokens as number) <= 0) continue;
    const day = (row.created_at as string).slice(0, 10);
    const key = `${row.user_id}\u0000${day}\u0000${row.category}`;
    const t = totals.get(key) ?? { user_id: row.user_id, day, category: row.category, tokens: 0 };
    t.tokens = (t.tokens as number) + (row.tokens as number);
    totals.set(key, t);
  }
  return [...totals.values()];
}

/** Seconds and sessions per user and UTC day of the start, counting only sessions with seconds (as recordVoiceSeconds). */
export function voiceDaily(sessions: Doc[]): Doc[] {
  const totals = new Map<string, Doc>();
  for (const row of sessions) {
    const seconds = row.duration_seconds as number | null;
    if (seconds === null || seconds === undefined || seconds <= 0) continue;
    const day = (row.started_at as string).slice(0, 10);
    const key = `${row.user_id}\u0000${day}`;
    const t = totals.get(key) ?? { user_id: row.user_id, day, seconds: 0, sessions: 0 };
    t.seconds = (t.seconds as number) + seconds;
    t.sessions = (t.sessions as number) + 1;
    totals.set(key, t);
  }
  return [...totals.values()];
}

export function documentProblems(table: TargetTable, doc: Doc, key: string): Problem[] {
  const out: Problem[] = [];
  const invalid = schemaProblem(table, doc);
  if (invalid) out.push({ level: 'error', table, key, message: `schema: ${invalid}` });
  for (const p of valueProblems(doc)) out.push({ level: 'error', table, key, message: `value: ${p}` });
  const bytes = jsonBytes(doc);
  if (bytes > MAX_DOCUMENT_BYTES) out.push({ level: 'error', table, key, message: `document of ${bytes} bytes, over the 1 MiB limit` });
  else if (bytes > WARN_BYTES) out.push({ level: 'warning', table, key, message: `document of ${bytes} bytes, near the 1 MiB limit` });
  return out;
}

/** Every reference of plan 1.1 that points to no row, and every user_id without a profile. */
export function referenceProblems(rows: Record<TargetTable, Doc[]>): Problem[] {
  const out: Problem[] = [];
  const ids = new Map<TargetTable, Set<string>>();
  const idsOf = (table: TargetTable) => {
    let set = ids.get(table);
    if (!set) {
      set = new Set(rows[table].map((r) => String(r.id)));
      ids.set(table, set);
    }
    return set;
  };
  const broken = new Map<string, number>();
  for (const ref of REFERENCES) {
    const targets = idsOf(ref.to);
    for (const row of rows[ref.from]) {
      const value = row[ref.field];
      if (value === null || value === undefined) continue;
      if (!targets.has(String(value))) broken.set(`${ref.from}.${ref.field} → ${ref.to}`, (broken.get(`${ref.from}.${ref.field} → ${ref.to}`) ?? 0) + 1);
    }
  }
  const profiles = idsOf('user_profiles');
  for (const table of USER_TABLES) {
    for (const row of rows[table]) {
      if (!profiles.has(String(row.user_id))) broken.set(`${table}.user_id → user_profiles`, (broken.get(`${table}.user_id → user_profiles`) ?? 0) + 1);
    }
  }
  for (const [ref, n] of broken) out.push({ level: 'error', table: ref.split('.')[0], field: ref, message: `${n} rows point to nothing` });
  return out;
}

/** lesson_drills.audio_path values that name no file of the bucket. */
export function missingAudio(drills: Doc[], paths: Iterable<string>): string[] {
  const have = new Set(paths);
  return drills.map((d) => d.audio_path).filter((p): p is string => typeof p === 'string' && !have.has(p));
}

/** The definition a course wrote for a new concept, with the source's title in it (pipeline.ts before 2026-12-07). */
const TITLED_DEFINITION = /^Key topic from "[\s\S]*": ([\s\S]*)$/;

/**
 * `concepts.created_by` (convex/tables/content.ts), which Supabase did not
 * have: null for the curriculum, the user's id for a concept a course of
 * that user created, whose name and definition come from that user's content.
 *
 * A concept is the curriculum's unless its id is `auto-…` (the ids
 * pipeline.ts and link-concepts.ts give a course's new concepts). An `auto-`
 * concept goes to the one user whose private courses, sections or own
 * resources link it; to the curriculum if a base resource links it or more
 * than one user does; and, linked by nothing (its course was deleted), to the
 * only user with private courses or own resources if there is exactly one,
 * else to the curriculum.
 *
 * Also drops the source's title from the definitions courses wrote
 * (`Key topic from "<title>": <section>` → `Key topic: <section>`), as
 * pipeline.ts writes them now: a definition is read by whoever reads the concept.
 */
function conceptOwners(converted: Record<SourceTable, Doc[]>, note: (what: string) => void): void {
  const resourceOwner = new Map(converted.resources.map((r) => [r.id as string, (r.created_by as string | null) ?? null]));
  const userResourceOwner = new Map(converted.user_resources.map((r) => [r.id as string, r.user_id as string]));
  const owners = new Map<string, Set<string | null>>();
  const add = (concept_id: unknown, owner: string | null | undefined) => {
    if (owner === undefined) return;
    const set = owners.get(concept_id as string) ?? new Set<string | null>();
    set.add(owner);
    owners.set(concept_id as string, set);
  };
  for (const link of converted.resource_concepts) add(link.concept_id, resourceOwner.get(link.resource_id as string));
  for (const section of converted.resource_sections) add(section.concept_id, resourceOwner.get(section.resource_id as string));
  for (const link of converted.user_resource_concepts ?? []) add(link.concept_id, userResourceOwner.get(link.user_resource_id as string));
  const privateUsers = new Set<string>([
    ...[...resourceOwner.values()].filter((o): o is string => o !== null),
    ...userResourceOwner.values(),
  ]);
  const onlyUser = privateUsers.size === 1 ? [...privateUsers][0] : null;

  for (const concept of converted.concepts) {
    const definition = concept.canonical_definition;
    if (typeof definition === 'string') {
      const titled = TITLED_DEFINITION.exec(definition);
      if (titled) {
        concept.canonical_definition = `Key topic: ${titled[1]}`;
        note('concepts: source title dropped from a course definition');
      }
    }
    concept.created_by = null;
    if (!String(concept.id).startsWith('auto-')) continue;
    const linked = owners.get(concept.id as string);
    if (!linked || linked.size === 0) {
      concept.created_by = onlyUser;
      note(onlyUser ? 'concepts: unlinked course concept given to the only user with private content' : 'concepts: unlinked course concept left to the curriculum');
    } else if (linked.size === 1 && !linked.has(null)) {
      concept.created_by = [...linked][0];
      note('concepts: course concept owned by its user');
    } else {
      note('concepts: course concept shared with the curriculum or several users, left to the curriculum');
    }
  }
}
