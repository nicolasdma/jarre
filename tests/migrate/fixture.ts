/**
 * A synthetic export: one or two rows per live table, shaped the way
 * PostgREST returns them (timestamptz with microseconds and an offset, the
 * moved columns in place, the added ones absent), consistent references, two
 * auth users (one without a profile) and two audio files. No real data.
 *
 * Every column a table's schema declares is filled from its validator, then
 * the ids, references and dates are set by hand, so a schema change shows up
 * here as a failing transform instead of passing unnoticed.
 */

import { tableValidator } from '../../scripts/migrate/lib/convexValues';
import { SOURCE_TABLE_NAMES, type SourceTable } from '../../scripts/migrate/lib/tables';
import type { AuthUser, ExportSnapshot, FileEntry, SourceRecord } from '../../scripts/migrate/lib/transform';

export const OWNER_ID = '11111111-1111-4111-8111-111111111111';
export const GUEST_ID = '22222222-2222-4222-8222-222222222222';
export const OWNER_EMAIL = 'Owner@Example.com';
export const GUEST_EMAIL = 'guest@example.com';

/** A Postgres timestamptz as PostgREST prints it. */
export const pgTime = (day: number, micro = '123456') => `2026-11-${String(day).padStart(2, '0')}T10:00:00.${micro}+00:00`;

type V = { kind: string; members?: V[]; value?: unknown; element?: V; fields?: Record<string, V> };

function sample(validator: V): unknown {
  switch (validator.kind) {
    case 'string':
      return 'text';
    case 'float64':
      return 1;
    case 'boolean':
      return true;
    case 'literal':
      return validator.value;
    case 'array':
      return [];
    case 'any':
      return { note: 'json' };
    case 'union': {
      const nonNull = validator.members!.find((m) => m.kind !== 'null');
      return sample(nonNull ?? validator.members![0]);
    }
    default:
      return null;
  }
}

function base(table: SourceTable): SourceRecord {
  const fields = tableValidator(table).fields as Record<string, V>;
  return Object.fromEntries(Object.entries(fields).map(([name, v]) => [name, sample(v)]));
}

const ADDED: Partial<Record<SourceTable, string[]>> = {
  resources: ['content_version', 'section_count', 'drill_count'],
  inline_quizzes: ['resource_id'],
  video_segments: ['resource_id'],
  user_profiles: ['email'],
};

const T = pgTime(3);

/** Ids every reference uses. */
export const ID = {
  concept: 'concept-1',
  concept2: 'concept-2',
  resource: 'resource-1',
  project: 'project-1',
  section: '33333333-0000-4000-8000-000000000001',
  quiz: '33333333-0000-4000-8000-000000000002',
  video: '33333333-0000-4000-8000-000000000003',
  drill: '33333333-0000-4000-8000-000000000004',
  question: '33333333-0000-4000-8000-000000000005',
  card: '33333333-0000-4000-8000-000000000006',
  evaluation: '33333333-0000-4000-8000-000000000007',
  evalQuestion: '33333333-0000-4000-8000-000000000008',
  session: '33333333-0000-4000-8000-000000000009',
  userResource: '33333333-0000-4000-8000-00000000000a',
  // Two lines of one session in the same millisecond: the later one has the smaller id.
  lineLater: '33333333-0000-4000-8000-0000000000b1',
  lineEarlier: '33333333-0000-4000-8000-0000000000b2',
} as const;

export const AUDIO_PATH = `${ID.resource}/drill-1.m4a`;

const OVERRIDES: Record<SourceTable, SourceRecord[]> = {
  user_profiles: [{ id: OWNER_ID, last_active_at: T, created_at: pgTime(1), updated_at: T, daily_xp_date: '2026-11-03', current_phase: '1' }],
  token_usage: [
    { id: 'aaaaaaaa-0000-4000-8000-000000000001', user_id: OWNER_ID, category: 'voice', tokens: 100, created_at: pgTime(3) },
    { id: 'aaaaaaaa-0000-4000-8000-000000000002', user_id: OWNER_ID, category: 'voice', tokens: 50, created_at: pgTime(3, '999999') },
    { id: 'aaaaaaaa-0000-4000-8000-000000000003', user_id: OWNER_ID, category: 'voice', tokens: 0, created_at: pgTime(4) },
  ],
  processed_stripe_events: [{ event_id: 'evt_1', processed_at: T }],
  processed_lemonsqueezy_events: [{ event_id: 'ls_1', processed_at: T }],
  concepts: [
    { id: ID.concept, slug: ID.concept, created_at: T, updated_at: T },
    { id: ID.concept2, slug: ID.concept2, created_at: T, updated_at: T },
  ],
  concept_prerequisites: [{ concept_id: ID.concept2, prerequisite_id: ID.concept }],
  resources: [
    {
      id: ID.resource,
      created_at: T,
      updated_at: T,
      created_by: null,
      estimated_hours: 2.5,
      interview: { questions: [{ q: 'why' }] },
      activate_data: null,
    },
  ],
  resource_concepts: [{ resource_id: ID.resource, concept_id: ID.concept }],
  resource_sections: [{ id: ID.section, resource_id: ID.resource, concept_id: ID.concept, paragraph_range: [1, 4], created_at: T }],
  inline_quizzes: [{ id: ID.quiz, section_id: ID.section, created_at: T }],
  video_segments: [{ id: ID.video, section_id: ID.section, created_at: T }],
  lesson_drills: [{ id: ID.drill, resource_id: ID.resource, concept_id: ID.concept, audio_path: AUDIO_PATH, created_at: T, updated_at: T }],
  question_bank: [
    { id: ID.question, concept_id: ID.concept, related_concept_id: null, resource_section_id: ID.section, type: 'definition', created_at: T, updated_at: T },
  ],
  concept_cards: [{ id: ID.card, concept_id: ID.concept, related_concept_id: ID.concept2, created_at: T }],
  projects: [{ id: ID.project, deliverables: ['a demo'], created_at: T, updated_at: T }],
  project_concepts: [{ project_id: ID.project, concept_id: ID.concept }],
  curriculum_phase_metadata: [{ track: 'ai', phase: '1', outcomes_es: ['x'], outcomes_en: ['x'], created_at: T, updated_at: T }],
  section_translations: [{ id: 'bbbbbbbb-0000-4000-8000-000000000001', section_id: ID.section, translated_at: T }],
  resource_translations: [{ id: 'bbbbbbbb-0000-4000-8000-000000000002', resource_id: ID.resource, translated_at: null }],
  quiz_translations: [{ id: 'bbbbbbbb-0000-4000-8000-000000000003', quiz_id: ID.quiz, translated_at: T }],
  concept_progress: [
    { id: 'cccccccc-0000-4000-8000-000000000001', user_id: OWNER_ID, concept_id: ID.concept, level: '2', level_2_project_id: ID.project, last_evaluated_at: T, created_at: T, updated_at: pgTime(2) },
  ],
  mastery_history: [{ id: 'cccccccc-0000-4000-8000-000000000002', user_id: OWNER_ID, concept_id: ID.concept, old_level: '1', new_level: '2', trigger_type: 'evaluation', created_at: T }],
  learn_progress: [
    { id: 'cccccccc-0000-4000-8000-000000000003', user_id: OWNER_ID, resource_id: ID.resource, completed_sections: [0, 1], section_state: { [ID.section]: { done: true } }, created_at: T, updated_at: T },
  ],
  project_progress: [
    { id: 'cccccccc-0000-4000-8000-000000000004', user_id: OWNER_ID, project_id: ID.project, status: 'in_progress', started_at: T, completed_at: null, created_at: T, updated_at: T },
  ],
  exercise_results: [{ id: 'cccccccc-0000-4000-8000-000000000005', user_id: OWNER_ID, section_id: ID.section, concept_id: null, created_at: T }],
  xp_events: [{ id: 'cccccccc-0000-4000-8000-000000000006', user_id: OWNER_ID, created_at: T }],
  review_schedule: [
    { id: 'dddddddd-0000-4000-8000-000000000001', user_id: OWNER_ID, card_id: ID.card, question_id: null, last_rating: 'good', next_review_at: pgTime(1), last_reviewed_at: T, fsrs_last_review: T, created_at: T, updated_at: pgTime(5) },
    { id: 'dddddddd-0000-4000-8000-000000000002', user_id: OWNER_ID, card_id: null, question_id: ID.question, last_rating: null, next_review_at: '2099-01-01T00:00:00+00:00', last_reviewed_at: null, fsrs_last_review: null, created_at: T, updated_at: T },
  ],
  evaluations: [{ id: ID.evaluation, user_id: OWNER_ID, resource_id: ID.resource, status: 'completed', voice_session_id: ID.session, created_at: T, completed_at: T }],
  evaluation_questions: [{ id: ID.evalQuestion, evaluation_id: ID.evaluation, concept_id: ID.concept, related_concept_id: null, type: 'explanation', created_at: T }],
  evaluation_responses: [{ id: 'eeeeeeee-0000-4000-8000-000000000001', question_id: ID.evalQuestion, created_at: T }],
  voice_sessions: [
    { id: ID.session, user_id: OWNER_ID, section_id: ID.section, resource_id: ID.resource, user_resource_id: null, duration_seconds: 90, started_at: pgTime(3), ended_at: T, last_activity_at: T, digest_updated_at: null },
    { id: '33333333-0000-4000-8000-00000000000b', user_id: OWNER_ID, section_id: null, resource_id: null, user_resource_id: ID.userResource, duration_seconds: null, started_at: pgTime(4), ended_at: null, last_activity_at: null, digest_updated_at: null },
  ],
  voice_transcripts: [
    { id: ID.lineLater, session_id: ID.session, role: 'model', timestamp: pgTime(3, '500900'), client_seq: 2 },
    { id: ID.lineEarlier, session_id: ID.session, role: 'user', timestamp: pgTime(3, '500100'), client_seq: null, client_turn_id: null },
  ],
  learner_concept_memory: [{ id: 'ffffffff-0000-4000-8000-000000000001', user_id: OWNER_ID, concept_id: ID.concept, updated_at: T, last_seen_at: null }],
  learner_evidence: [
    { id: 7, user_id: OWNER_ID, resource_id: ID.resource, section_id: ID.section, concept_id: ID.concept, session_id: ID.session, transcript_seq: 2, at: T },
  ],
  section_annotations: [{ id: 'abababab-0000-4000-8000-000000000001', user_id: OWNER_ID, section_id: ID.section, created_at: T, updated_at: T }],
  resource_notes: [{ id: 'abababab-0000-4000-8000-000000000002', user_id: OWNER_ID, resource_id: ID.resource, sections: [], created_at: T, updated_at: T }],
  user_resources: [{ id: ID.userResource, user_id: OWNER_ID, raw_content: 'a long transcript', created_at: T, updated_at: T }],
  user_resource_concepts: [{ id: 'abababab-0000-4000-8000-000000000003', user_resource_id: ID.userResource, concept_id: ID.concept, created_at: T }],
  consumption_log: [{ id: 'abababab-0000-4000-8000-000000000004', user_id: OWNER_ID, resource_id: ID.resource, user_resource_id: null, concepts_touched: [ID.concept], created_at: T }],
  insight_suggestions: [{ id: 'abababab-0000-4000-8000-000000000005', user_id: OWNER_ID, concept_ids: [], created_at: T, expires_at: null }],
  pipeline_jobs: [
    { id: 'abababab-0000-4000-8000-000000000006', user_id: OWNER_ID, status: 'completed', current_stage: null, failed_stage: null, error: null, created_at: T, updated_at: T, curriculum_resource_id: null },
    { id: 'abababab-0000-4000-8000-000000000007', user_id: OWNER_ID, status: 'processing', current_stage: 'segment', failed_stage: null, error: null, created_at: T, updated_at: T, curriculum_resource_id: null },
  ],
};

export const AUTH_USERS: AuthUser[] = [
  { id: OWNER_ID, email: OWNER_EMAIL, email_confirmed_at: pgTime(1), created_at: pgTime(1), providers: ['email', 'google'], display_name: null },
  { id: GUEST_ID, email: GUEST_EMAIL, email_confirmed_at: pgTime(2), created_at: pgTime(2, '000001'), providers: ['google'], display_name: null },
];

export const FILES: { entry: Omit<FileEntry, 'sha256'>; bytes: Uint8Array }[] = [
  { entry: { path: AUDIO_PATH, bytes: 4, content_type: 'audio/mp4', created_at: '2026-11-03T10:00:00.000Z' }, bytes: new Uint8Array([1, 2, 3, 4]) },
  { entry: { path: `${ID.resource}/drill-2.m4a`, bytes: 3, content_type: 'audio/mp4', created_at: '2026-11-03T10:00:00.000Z' }, bytes: new Uint8Array([9, 8, 7]) },
];

/** A fresh synthetic export; callers may mutate it. */
export async function syntheticExport(): Promise<{ snapshot: ExportSnapshot; files: Map<string, Uint8Array> }> {
  const tables = {} as Record<SourceTable, SourceRecord[]>;
  for (const table of SOURCE_TABLE_NAMES) {
    tables[table] = OVERRIDES[table].map((override) => {
      const row = { ...base(table), ...structuredClone(override) };
      for (const added of ADDED[table] ?? []) delete row[added];
      return row;
    });
  }
  const files = new Map<string, Uint8Array>();
  const entries: FileEntry[] = [];
  for (const f of FILES) {
    files.set(f.entry.path, f.bytes);
    const digest = await crypto.subtle.digest('SHA-256', f.bytes as unknown as ArrayBuffer);
    entries.push({ ...f.entry, sha256: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('') });
  }
  return {
    snapshot: { exportedAt: '2026-12-07T00:00:00.000Z', tables, authUsers: structuredClone(AUTH_USERS), files: entries },
    files,
  };
}
