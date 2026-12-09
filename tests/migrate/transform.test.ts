import { describe, expect, it } from 'vitest';
import { schemaTableNames, valueProblems } from '../../scripts/migrate/lib/convexValues';
import { batches } from '../../scripts/migrate/lib/target';
import { IMPORT_ORDER, INTERRUPTED_JOB_ERROR, MIGRATION_KEYS, SOURCE_TABLE_NAMES } from '../../scripts/migrate/lib/tables';
import { keyOf, transformAll, type Problem } from '../../scripts/migrate/lib/transform';
import { GUEST_EMAIL, GUEST_ID, ID, OWNER_ID, pgTime, syntheticExport } from './fixture';

const errors = (problems: Problem[]) => problems.filter((p) => p.level === 'error');

describe('the table lists', () => {
  it('cover the 41 live tables, the 5 derived ones and nothing dead', () => {
    expect(SOURCE_TABLE_NAMES).toHaveLength(41);
    expect(IMPORT_ORDER).toHaveLength(46);
    expect(new Set(IMPORT_ORDER).size).toBe(46);
    for (const dead of ['section_notes', 'curricula', 'curriculum_resources', 'user_notes', 'voice_tool_calls']) {
      expect(IMPORT_ORDER as readonly string[]).not.toContain(dead);
    }
  });

  it('give every imported table a key in convex/migrate.ts, and every schema table with a Postgres source is imported', () => {
    for (const table of IMPORT_ORDER) expect(MIGRATION_KEYS[table], table).toBeDefined();
    const notImported = schemaTableNames().filter((t) => !(IMPORT_ORDER as readonly string[]).includes(t));
    // lesson_audio is written by the file step; stage outputs are not migrated (decision 3);
    // interview_reports (2026-12-08) and voice_session_traces (2026-12-09) were born in Convex and have no Postgres rows.
    expect(notImported.sort()).toEqual(['interview_reports', 'lesson_audio', 'pipeline_stage_outputs', 'voice_session_traces']);
  });
});

describe('transformAll on a synthetic export', () => {
  it('turns every table into documents the schema accepts, with no problem', async () => {
    const { snapshot } = await syntheticExport();
    const out = transformAll(snapshot);
    expect(out.problems).toEqual([]);
    for (const table of SOURCE_TABLE_NAMES) {
      if (table === 'user_profiles') continue;
      expect(out.rows[table], table).toHaveLength(snapshot.tables[table].length);
    }
  });

  it('writes timestamps as toISOString in UTC, dates as YYYY-MM-DD, and counts the lost microseconds', async () => {
    const { snapshot } = await syntheticExport();
    snapshot.tables.concepts[0].created_at = '2026-11-03T07:00:00.123456-03:00';
    const out = transformAll(snapshot);
    const concept = out.rows.concepts.find((c) => c.id === ID.concept)!;
    expect(concept.created_at).toBe('2026-11-03T10:00:00.123Z');
    expect(out.rows.user_profiles.find((p) => p.id === OWNER_ID)!.daily_xp_date).toBe('2026-11-03');
    expect(out.notes['timestamps truncated to milliseconds']).toBeGreaterThan(0);
  });

  it('keeps nulls as null and keeps a bigint as a number', async () => {
    const { snapshot } = await syntheticExport();
    snapshot.tables.learner_evidence[0].id = '7';
    const out = transformAll(snapshot);
    expect(out.rows.learner_evidence[0].id).toBe(7);
    const later = out.rows.voice_sessions.find((s) => s.user_resource_id === ID.userResource)!;
    expect(later.ended_at).toBeNull();
    expect('ended_at' in later).toBe(true);
  });

  it('refuses a bigint past 2^53 instead of rounding it', async () => {
    const { snapshot } = await syntheticExport();
    snapshot.tables.voice_transcripts[0].client_seq = '9007199254740993';
    expect(errors(transformAll(snapshot).problems).map((p) => p.field)).toContain('client_seq');
  });

  it('splits resources and user_resources into a row and a body, and sets content_version', async () => {
    const { snapshot } = await syntheticExport();
    const out = transformAll(snapshot);
    const resource = out.rows.resources[0];
    expect(resource).not.toHaveProperty('interview');
    expect(resource).not.toHaveProperty('activate_data');
    expect(resource.content_version).toBe(1);
    expect(out.rows.resource_bodies).toEqual([{ resource_id: ID.resource, interview: { questions: [{ q: 'why' }] }, activate_data: null }]);
    expect(out.rows.user_resources[0]).not.toHaveProperty('raw_content');
    expect(out.rows.user_resource_bodies).toEqual([{ user_resource_id: ID.userResource, raw_content: 'a long transcript' }]);
  });

  it('gives each course concept its user and drops the source title from course definitions', async () => {
    const { snapshot } = await syntheticExport();
    const T = pgTime(2);
    const concept = (id: string, canonical_definition: string) =>
      ({ ...snapshot.tables.concepts[0], id, slug: id, name: id, canonical_definition, created_at: T, updated_at: T });
    snapshot.tables.concepts.push(
      concept('auto-private', 'Key topic from "My secret video": Private topic'),
      concept('auto-base', 'Key topic from "A public lecture": Public topic'),
      concept('auto-own', 'An extracted description'),
      concept('auto-orphan', 'Left behind'),
    );
    snapshot.tables.resources.push({ ...snapshot.tables.resources[0], id: 'private-course', created_by: GUEST_ID });
    const link = snapshot.tables.resource_concepts[0];
    snapshot.tables.resource_concepts.push(
      { ...link, resource_id: 'private-course', concept_id: 'auto-private' },
      { ...link, resource_id: ID.resource, concept_id: 'auto-base' },
    );
    snapshot.tables.user_resource_concepts.push({
      ...snapshot.tables.user_resource_concepts[0], id: 'abababab-0000-4000-8000-0000000000ff', concept_id: 'auto-own',
    });
    const out = transformAll(snapshot);
    expect(errors(out.problems)).toEqual([]);
    const byId = new Map(out.rows.concepts.map((c) => [c.id, c]));
    expect(byId.get('auto-private')).toMatchObject({ created_by: GUEST_ID, canonical_definition: 'Key topic: Private topic' });
    expect(byId.get('auto-base')).toMatchObject({ created_by: null, canonical_definition: 'Key topic: Public topic' });
    const userResourceOwner = snapshot.tables.user_resources[0].user_id;
    expect(byId.get('auto-own')).toMatchObject({ created_by: userResourceOwner, canonical_definition: 'An extracted description' });
    // Two users have private content here: an unlinked course concept cannot be placed and stays with the curriculum.
    expect(byId.get('auto-orphan')?.created_by).toBeNull();
    expect(byId.get(ID.concept)?.created_by).toBeNull();
    expect(JSON.stringify(out.rows.concepts)).not.toContain('My secret video');
  });

  it('gives quizzes and video segments the resource of their section', async () => {
    const { snapshot } = await syntheticExport();
    const out = transformAll(snapshot);
    expect(out.rows.inline_quizzes[0].resource_id).toBe(ID.resource);
    expect(out.rows.video_segments[0].resource_id).toBe(ID.resource);
  });

  it('reports a quiz whose section is not in the export', async () => {
    const { snapshot } = await syntheticExport();
    snapshot.tables.inline_quizzes[0].section_id = '00000000-0000-4000-8000-000000000000';
    const problems = errors(transformAll(snapshot).problems);
    expect(problems.some((p) => p.table === 'inline_quizzes' && p.field === 'section_id')).toBe(true);
  });

  it('drops stage_outputs and fails the jobs still processing', async () => {
    const { snapshot } = await syntheticExport();
    snapshot.tables.pipeline_jobs[0].stage_outputs = { big: 'x' };
    const out = transformAll(snapshot);
    expect(out.problems).toEqual([]);
    expect(out.rows.pipeline_jobs.every((j) => !('stage_outputs' in j))).toBe(true);
    expect(out.notes['pipeline_jobs.stage_outputs dropped']).toBe(1);
    const interrupted = out.rows.pipeline_jobs.find((j) => j.id === 'abababab-0000-4000-8000-000000000007')!;
    expect(interrupted).toMatchObject({ status: 'failed', error: INTERRUPTED_JOB_ERROR, failed_stage: 'segment' });
    expect(out.rows.pipeline_jobs.find((j) => j.id === 'abababab-0000-4000-8000-000000000006')!.status).toBe('completed');
  });

  it('gives each profile its lower-cased email and creates the missing one the way handle_new_user did', async () => {
    const { snapshot } = await syntheticExport();
    const out = transformAll(snapshot);
    expect(out.rows.user_profiles).toHaveLength(2);
    expect(out.rows.user_profiles.find((p) => p.id === OWNER_ID)!.email).toBe('owner@example.com');
    expect(out.rows.user_profiles.find((p) => p.id === GUEST_ID)).toEqual({
      id: GUEST_ID,
      display_name: 'User',
      current_phase: '1',
      total_evaluations: 0,
      streak_days: 0,
      last_active_at: null,
      created_at: '2026-11-02T10:00:00.000Z',
      updated_at: '2026-11-02T10:00:00.000Z',
      language: 'es',
      total_xp: 0,
      xp_level: 1,
      daily_xp_earned: 0,
      daily_xp_date: '2026-11-02',
      daily_xp_target: 50,
      longest_streak: 0,
      stripe_customer_id: null,
      subscription_status: 'free',
      lemonsqueezy_customer_id: null,
      lemonsqueezy_subscription_id: null,
      email: GUEST_EMAIL,
    });
  });

  it('flags an auth user that has no email: it could not sign in', async () => {
    const { snapshot } = await syntheticExport();
    snapshot.authUsers[1].email = null;
    expect(errors(transformAll(snapshot).problems).some((p) => p.field === 'email' && p.key === GUEST_ID)).toBe(true);
  });

  it('computes review_stats, usage_daily and voice_daily the way the model helpers keep them', async () => {
    const { snapshot } = await syntheticExport();
    const out = transformAll(snapshot);
    expect(out.rows.review_stats).toEqual([{ user_id: OWNER_ID, total: 2, cards: 1, questions: 1, updated_at: '2026-11-05T10:00:00.123Z' }]);
    // Two rows on one day are summed; the row with 0 tokens is not recorded (recordTokens).
    expect(out.rows.usage_daily).toEqual([{ user_id: OWNER_ID, day: '2026-11-03', category: 'voice', tokens: 150 }]);
    // The session without seconds does not count (recordVoiceSeconds).
    expect(out.rows.voice_daily).toEqual([{ user_id: OWNER_ID, day: '2026-11-03', seconds: 90, sessions: 1 }]);
  });

  it('orders transcripts for insertion by their microsecond, not by id, so ties keep their order', async () => {
    const { snapshot } = await syntheticExport();
    const out = transformAll(snapshot);
    const lines = out.rows.voice_transcripts;
    expect(lines[0].timestamp).toBe(lines[1].timestamp);
    expect(lines.map((l) => l.id)).toEqual([ID.lineEarlier, ID.lineLater]);
  });

  it('reports a column the schema does not know and one the export lacks', async () => {
    const { snapshot } = await syntheticExport();
    snapshot.tables.concepts[0].surprise = 1;
    delete snapshot.tables.concepts[1].track;
    const problems = errors(transformAll(snapshot).problems);
    expect(problems).toContainEqual(expect.objectContaining({ table: 'concepts', field: 'surprise', message: 'column the schema does not have' }));
    expect(problems).toContainEqual(expect.objectContaining({ table: 'concepts', field: 'track', message: 'column missing from the export' }));
  });

  it('reports a value of the wrong type through the schema validator', async () => {
    const { snapshot } = await syntheticExport();
    snapshot.tables.review_schedule[0].last_rating = 'great';
    const problems = errors(transformAll(snapshot).problems);
    expect(problems.some((p) => p.table === 'review_schedule' && p.message.startsWith('schema:'))).toBe(true);
  });

  it('reports a document over 1 MiB and warns near it', async () => {
    const { snapshot } = await syntheticExport();
    snapshot.tables.resources[0].interview = { text: 'x'.repeat(1024 * 1024) };
    snapshot.tables.user_resources[0].raw_content = 'y'.repeat(950 * 1024);
    const out = transformAll(snapshot);
    expect(errors(out.problems)).toContainEqual(expect.objectContaining({ table: 'resource_bodies', message: expect.stringContaining('over the 1 MiB limit') }));
    expect(out.problems).toContainEqual(expect.objectContaining({ level: 'warning', table: 'user_resource_bodies' }));
  });

  it('reports a reference that points to nothing and a user_id without a profile', async () => {
    const { snapshot } = await syntheticExport();
    snapshot.tables.lesson_drills[0].concept_id = 'no-such-concept';
    snapshot.tables.xp_events[0].user_id = '99999999-9999-4999-8999-999999999999';
    const fields = errors(transformAll(snapshot).problems).map((p) => p.field);
    expect(fields).toContain('lesson_drills.concept_id → concepts');
    expect(fields).toContain('xp_events.user_id → user_profiles');
  });

  it('reports two rows with the same key', async () => {
    const { snapshot } = await syntheticExport();
    snapshot.tables.concept_prerequisites.push({ ...snapshot.tables.concept_prerequisites[0] });
    expect(errors(transformAll(snapshot).problems).map((p) => p.message)).toContain('two rows with the same key');
  });
});

describe('valueProblems: what Convex refuses inside a document', () => {
  it('passes plain JSON with underscores inside', () => {
    expect(valueProblems({ a: { _inner: [1, { b: 'c' }] } })).toEqual([]);
  });

  it('refuses $ keys, non-ASCII keys, deep nesting, long arrays and a top-level underscore', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 17; i++) deep = { d: deep };
    const found = valueProblems({
      _top: 1,
      json: { $ref: 1, 'acción': 2 },
      deep,
      list: new Array(8193).fill(0),
    }).join('\n');
    expect(found).toContain('_top: a top-level field cannot start with "_"');
    expect(found).toContain('json.$ref: field name starts with "$"');
    expect(found).toContain('json.acción: field name has a character outside non-control ASCII');
    expect(found).toContain('nested deeper than 16 levels');
    expect(found).toContain('array of 8193 items');
  });
});

describe('batches', () => {
  it('keeps at most 200 rows and 4 MiB per batch, and a big row alone', () => {
    const rows = Array.from({ length: 450 }, (_, i) => ({ id: String(i) }));
    expect(batches(rows).map((b) => b.length)).toEqual([200, 200, 50]);
    const big = { id: 'big', text: 'x'.repeat(3 * 1024 * 1024) };
    const sized = batches([{ id: 'a' }, big, { id: 'b', text: 'x'.repeat(2 * 1024 * 1024) }]);
    expect(sized.map((b) => b.map((r) => r.id))).toEqual([['a', 'big'], ['b']]);
  });
});

describe('keyOf', () => {
  it('joins the fields of the table key', () => {
    expect(keyOf('concept_prerequisites', { concept_id: 'a', prerequisite_id: 'b' })).toBe('a\u0000b');
    expect(keyOf('learner_evidence', { id: 7 })).toBe('7');
    expect(pgTime(3)).toBe('2026-11-03T10:00:00.123456+00:00');
  });
});
