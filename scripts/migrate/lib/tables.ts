/**
 * What the migration moves and how each Postgres column turns into a Convex
 * field (plan 1.1, 4.2). One entry per live table: the 35 dead tables, the
 * `source-documents` bucket and `pipeline_jobs.stage_outputs` are not here on
 * purpose (plan 1.2, decision 3), so nothing reads them.
 *
 * Column types come from the PostgREST OpenAPI of production (plan 1.1):
 *   timestamps  timestamptz, written back as `toISOString()` (UTC, milliseconds)
 *   dates       date, as YYYY-MM-DD
 *   bigints     bigint, as a number (they are small sequences; a value past
 *               2^53 is an error, not a silent rounding)
 */

export { MIGRATION_KEYS } from '../../../convex/migrate';

export type SourceTable = keyof typeof SOURCE_TABLES;

type SourceSpec = {
  /** Primary key columns: the export pages ordered by them, the import finds a row by them. */
  readonly pk: readonly string[];
  readonly timestamps?: readonly string[];
  readonly dates?: readonly string[];
  readonly bigints?: readonly string[];
  /**
   * Explicit columns for the export's select, when `*` would read something
   * the migration must not move. Only pipeline_jobs needs it.
   */
  readonly select?: readonly string[];
};

const ts = (...names: string[]) => names;

export const SOURCE_TABLES = {
  // account
  user_profiles: { pk: ['id'], timestamps: ts('last_active_at', 'created_at', 'updated_at'), dates: ['daily_xp_date'] },
  token_usage: { pk: ['id'], timestamps: ts('created_at') },
  processed_stripe_events: { pk: ['event_id'], timestamps: ts('processed_at') },
  processed_lemonsqueezy_events: { pk: ['event_id'], timestamps: ts('processed_at') },
  // content
  concepts: { pk: ['id'], timestamps: ts('created_at', 'updated_at') },
  concept_prerequisites: { pk: ['concept_id', 'prerequisite_id'] },
  resources: { pk: ['id'], timestamps: ts('created_at', 'updated_at') },
  resource_concepts: { pk: ['resource_id', 'concept_id'] },
  resource_sections: { pk: ['id'], timestamps: ts('created_at') },
  inline_quizzes: { pk: ['id'], timestamps: ts('created_at') },
  video_segments: { pk: ['id'], timestamps: ts('created_at') },
  lesson_drills: { pk: ['id'], timestamps: ts('created_at', 'updated_at') },
  question_bank: { pk: ['id'], timestamps: ts('created_at', 'updated_at') },
  concept_cards: { pk: ['id'], timestamps: ts('created_at') },
  projects: { pk: ['id'], timestamps: ts('created_at', 'updated_at') },
  project_concepts: { pk: ['project_id', 'concept_id'] },
  curriculum_phase_metadata: { pk: ['track', 'phase'], timestamps: ts('created_at', 'updated_at') },
  // translations
  section_translations: { pk: ['id'], timestamps: ts('translated_at') },
  resource_translations: { pk: ['id'], timestamps: ts('translated_at') },
  quiz_translations: { pk: ['id'], timestamps: ts('translated_at') },
  // progress
  concept_progress: { pk: ['id'], timestamps: ts('last_evaluated_at', 'created_at', 'updated_at') },
  mastery_history: { pk: ['id'], timestamps: ts('created_at') },
  learn_progress: { pk: ['id'], timestamps: ts('created_at', 'updated_at') },
  project_progress: { pk: ['id'], timestamps: ts('started_at', 'completed_at', 'created_at', 'updated_at') },
  exercise_results: { pk: ['id'], timestamps: ts('created_at') },
  xp_events: { pk: ['id'], timestamps: ts('created_at') },
  // review
  review_schedule: {
    pk: ['id'],
    timestamps: ts('next_review_at', 'last_reviewed_at', 'created_at', 'updated_at', 'fsrs_last_review'),
  },
  // evaluations
  evaluations: { pk: ['id'], timestamps: ts('created_at', 'completed_at') },
  evaluation_questions: { pk: ['id'], timestamps: ts('created_at') },
  evaluation_responses: { pk: ['id'], timestamps: ts('created_at') },
  // voice
  voice_sessions: { pk: ['id'], timestamps: ts('started_at', 'ended_at', 'last_activity_at', 'digest_updated_at') },
  voice_transcripts: { pk: ['id'], timestamps: ts('timestamp'), bigints: ['client_seq'] },
  learner_concept_memory: { pk: ['id'], timestamps: ts('updated_at', 'last_seen_at') },
  learner_evidence: { pk: ['id'], timestamps: ts('at'), bigints: ['id'] },
  // notes
  section_annotations: { pk: ['id'], timestamps: ts('created_at', 'updated_at') },
  resource_notes: { pk: ['id'], timestamps: ts('created_at', 'updated_at') },
  // own resources
  user_resources: { pk: ['id'], timestamps: ts('created_at', 'updated_at') },
  user_resource_concepts: { pk: ['id'], timestamps: ts('created_at') },
  consumption_log: { pk: ['id'], timestamps: ts('created_at') },
  insight_suggestions: { pk: ['id'], timestamps: ts('created_at', 'expires_at') },
  pipeline_jobs: {
    pk: ['id'],
    timestamps: ts('created_at', 'updated_at'),
    // Everything but stage_outputs (39 MB of intermediate outputs, decision 3).
    select: [
      'id', 'user_id', 'url', 'video_id', 'title', 'language', 'status', 'current_stage', 'stages_completed',
      'total_stages', 'resource_id', 'error', 'failed_stage', 'tokens_used', 'created_at', 'updated_at',
      'curriculum_resource_id',
    ],
  },
} as const satisfies Record<string, SourceSpec>;

export const SOURCE_TABLE_NAMES = Object.keys(SOURCE_TABLES) as SourceTable[];

/**
 * The order the import writes in (plan 4.2): users, content, progress, review,
 * evaluations, voice, notes, own resources, account. Convex enforces no
 * foreign key, so the order only decides what a half-finished run leaves.
 * Derived tables go right after the rows they are computed from.
 */
export const IMPORT_ORDER = [
  'user_profiles',
  // content
  'concepts', 'concept_prerequisites', 'resources', 'resource_bodies', 'resource_concepts', 'resource_sections',
  'inline_quizzes', 'video_segments', 'lesson_drills', 'question_bank', 'concept_cards', 'projects',
  'project_concepts', 'curriculum_phase_metadata',
  'section_translations', 'resource_translations', 'quiz_translations',
  // progress
  'concept_progress', 'mastery_history', 'learn_progress', 'project_progress', 'exercise_results', 'xp_events',
  // review
  'review_schedule', 'review_stats',
  // evaluations
  'evaluations', 'evaluation_questions', 'evaluation_responses',
  // voice
  'voice_sessions', 'voice_transcripts', 'voice_daily', 'learner_concept_memory', 'learner_evidence',
  // notes
  'section_annotations', 'resource_notes',
  // own resources
  'user_resources', 'user_resource_bodies', 'user_resource_concepts', 'consumption_log', 'insight_suggestions',
  'pipeline_jobs',
  // account
  'token_usage', 'usage_daily', 'processed_stripe_events', 'processed_lemonsqueezy_events',
] as const;

export type TargetTable = (typeof IMPORT_ORDER)[number];

/** Tables the import computes rather than copies (plan 3.6). */
export const DERIVED_TABLES = ['resource_bodies', 'user_resource_bodies', 'review_stats', 'usage_daily', 'voice_daily'] as const;

/**
 * Foreign keys of plan 1.1, checked on the transformed rows (dry-run) and on
 * Convex (verify). `nullable` references may be null. Every `user_id` must
 * name a stored profile. pipeline_jobs.curriculum_resource_id points at a
 * dead table and is not checked.
 */
export const REFERENCES: readonly { from: TargetTable; field: string; to: TargetTable; toField?: string }[] = [
  { from: 'concept_prerequisites', field: 'concept_id', to: 'concepts' },
  { from: 'concept_prerequisites', field: 'prerequisite_id', to: 'concepts' },
  { from: 'resource_bodies', field: 'resource_id', to: 'resources' },
  { from: 'resource_concepts', field: 'resource_id', to: 'resources' },
  { from: 'resource_concepts', field: 'concept_id', to: 'concepts' },
  { from: 'resource_sections', field: 'resource_id', to: 'resources' },
  { from: 'resource_sections', field: 'concept_id', to: 'concepts' },
  { from: 'inline_quizzes', field: 'section_id', to: 'resource_sections' },
  { from: 'inline_quizzes', field: 'resource_id', to: 'resources' },
  { from: 'video_segments', field: 'section_id', to: 'resource_sections' },
  { from: 'video_segments', field: 'resource_id', to: 'resources' },
  { from: 'lesson_drills', field: 'resource_id', to: 'resources' },
  { from: 'lesson_drills', field: 'concept_id', to: 'concepts' },
  { from: 'question_bank', field: 'concept_id', to: 'concepts' },
  { from: 'question_bank', field: 'related_concept_id', to: 'concepts' },
  { from: 'question_bank', field: 'resource_section_id', to: 'resource_sections' },
  { from: 'concept_cards', field: 'concept_id', to: 'concepts' },
  { from: 'concept_cards', field: 'related_concept_id', to: 'concepts' },
  { from: 'project_concepts', field: 'project_id', to: 'projects' },
  { from: 'project_concepts', field: 'concept_id', to: 'concepts' },
  { from: 'section_translations', field: 'section_id', to: 'resource_sections' },
  { from: 'resource_translations', field: 'resource_id', to: 'resources' },
  { from: 'quiz_translations', field: 'quiz_id', to: 'inline_quizzes' },
  { from: 'concept_progress', field: 'concept_id', to: 'concepts' },
  { from: 'concept_progress', field: 'level_2_project_id', to: 'projects' },
  { from: 'mastery_history', field: 'concept_id', to: 'concepts' },
  { from: 'learn_progress', field: 'resource_id', to: 'resources' },
  { from: 'project_progress', field: 'project_id', to: 'projects' },
  { from: 'exercise_results', field: 'section_id', to: 'resource_sections' },
  { from: 'exercise_results', field: 'concept_id', to: 'concepts' },
  { from: 'review_schedule', field: 'question_id', to: 'question_bank' },
  { from: 'review_schedule', field: 'card_id', to: 'concept_cards' },
  { from: 'evaluations', field: 'resource_id', to: 'resources' },
  { from: 'evaluations', field: 'voice_session_id', to: 'voice_sessions' },
  { from: 'evaluation_questions', field: 'evaluation_id', to: 'evaluations' },
  { from: 'evaluation_questions', field: 'concept_id', to: 'concepts' },
  { from: 'evaluation_questions', field: 'related_concept_id', to: 'concepts' },
  { from: 'evaluation_responses', field: 'question_id', to: 'evaluation_questions' },
  { from: 'voice_sessions', field: 'section_id', to: 'resource_sections' },
  { from: 'voice_sessions', field: 'resource_id', to: 'resources' },
  { from: 'voice_sessions', field: 'user_resource_id', to: 'user_resources' },
  { from: 'voice_transcripts', field: 'session_id', to: 'voice_sessions' },
  { from: 'learner_evidence', field: 'resource_id', to: 'resources' },
  { from: 'learner_evidence', field: 'section_id', to: 'resource_sections' },
  { from: 'learner_evidence', field: 'concept_id', to: 'concepts' },
  { from: 'learner_evidence', field: 'session_id', to: 'voice_sessions' },
  { from: 'section_annotations', field: 'section_id', to: 'resource_sections' },
  { from: 'resource_notes', field: 'resource_id', to: 'resources' },
  { from: 'user_resource_bodies', field: 'user_resource_id', to: 'user_resources' },
  { from: 'user_resource_concepts', field: 'user_resource_id', to: 'user_resources' },
  { from: 'user_resource_concepts', field: 'concept_id', to: 'concepts' },
  { from: 'consumption_log', field: 'resource_id', to: 'resources' },
  { from: 'consumption_log', field: 'user_resource_id', to: 'user_resources' },
];

/** Tables whose `user_id` names an owner: each must be a stored profile. */
export const USER_TABLES: readonly TargetTable[] = [
  'token_usage', 'usage_daily', 'concept_progress', 'mastery_history', 'learn_progress', 'project_progress',
  'exercise_results', 'xp_events', 'review_schedule', 'review_stats', 'evaluations', 'voice_sessions',
  'voice_daily', 'learner_concept_memory', 'learner_evidence', 'section_annotations', 'resource_notes',
  'user_resources', 'consumption_log', 'insight_suggestions', 'pipeline_jobs',
];

/** What the pipeline jobs that were still running when Supabase froze become (plan 4.2). */
export const INTERRUPTED_JOB_ERROR = 'Interrupted before the migration to Convex';
