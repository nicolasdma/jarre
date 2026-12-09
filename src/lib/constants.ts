/**
 * Jarre - Centralized Constants
 *
 * All pedagogical thresholds, limits, and system configuration.
 * Single source of truth — no magic numbers in route handlers.
 */

// ============================================================================
// MASTERY & PEDAGOGY
// ============================================================================

/** Score threshold for mastery level 0 → 1 advancement */
export const LEVEL_1_SCORE = 60;

/** Score threshold for mastery level 2 → 3 advancement */
export const LEVEL_3_SCORE = 80;

/** Score threshold for mastery level 3 → 4 advancement (teach session) */
export const LEVEL_4_SCORE = 80;

/** Minimum correct micro-test answers to advance 0 → 1 */
export const MICRO_TEST_THRESHOLD = 3;

// ============================================================================
// SM-2 SPACED REPETITION
// ============================================================================

/** Minimum ease factor (floor) */
export const SM2_MIN_EASE = 1.3;

/** Maximum ease factor (ceiling) */
export const SM2_MAX_EASE = 2.5;

/** Maximum interval between reviews (days) */
export const SM2_MAX_INTERVAL_DAYS = 180;

/** Score boundaries for rating derivation */
export const SCORE_RATING_BOUNDARIES = {
  easy: 80,
  hard: 50,
} as const;

/** Rubric total boundaries for rating derivation (0-6 scale) */
export const RUBRIC_RATING_BOUNDARIES = {
  easy: 5,
  hard: 3,
} as const;

/** Floor percentage for rubric normalization */
export const RUBRIC_FLOOR_PERCENT = 20;

/** Max rubric score (3 dimensions × 2 max each) */
export const RUBRIC_MAX_TOTAL = 6;

// ============================================================================
// REVIEW SESSION
// ============================================================================

/** Maximum cards per daily review session */
export const REVIEW_SESSION_CAP = 12;

/** Maximum open-ended questions per session (rest filled with MC/TF) */
export const REVIEW_MAX_OPEN = 3;

// ============================================================================
// FSRS SPACED REPETITION
// ============================================================================

/** Desired retention rate for FSRS scheduling (90% = review before 10% forgetting chance) */
export const FSRS_DESIRED_RETENTION = 0.9;

/** Score boundaries for FSRS rating derivation (from numeric scores) */
export const FSRS_SCORE_BOUNDARIES = {
  easy: 90,
  good: 70,
  hard: 50,
} as const;

// ============================================================================
// TEXT ANCHORING
// ============================================================================

/** Characters of context for highlight disambiguation */
export const ANCHOR_CONTEXT_LENGTH = 50;

// ============================================================================
// NOTES & CANVAS
// ============================================================================

/** Maximum canvas data size (bytes) */
export const MAX_CANVAS_SIZE = 10 * 1024 * 1024; // 10MB

// ============================================================================
// SELF-EXPLANATION
// ============================================================================

/** Length above which self-explanation is auto-considered genuine */
export const SELF_EXPLANATION_AUTO_GENUINE_LENGTH = 120;

// ============================================================================
// PDF PROXY
// ============================================================================

/** PDF cache time-to-live (ms) */
export const PDF_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

// ============================================================================
// ENGINE / PLAYGROUND
// ============================================================================

/** TCP command timeout (ms) */
export const ENGINE_COMMAND_TIMEOUT_MS = 5000;

/** Debug server timeout (ms) */
export const ENGINE_DEBUG_TIMEOUT_MS = 3000;

// ============================================================================
// XP SYSTEM
// ============================================================================

/** XP rewards per action */
export const XP_REWARDS = {
  REVIEW_CORRECT: 10,
  REVIEW_CORRECT_OPEN: 15,
  REVIEW_STREAK_BONUS: 5,     // every 3-streak on a card
  EVALUATION_COMPLETE: 25,
  EVALUATION_HIGH_SCORE: 15,  // score >= 80%
  VOICE_EVAL_COMPLETE: 30,    // voice evaluation (harder than text)
  SECTION_COMPLETE: 10,
  MASTERY_ADVANCE: 20,
  DAILY_GOAL_BONUS: 10,       // awarded by DB function
} as const;

// ============================================================================
// EXERCISES
// ============================================================================

/** Minimum score to consider an exercise "correct" */
export const EXERCISE_PASS_SCORE = 70;

// ============================================================================
// TOKEN BUDGETS (maxTokens for LLM calls)
// ============================================================================

/** Centralized maxTokens for all DeepSeek API calls */
export const TOKEN_BUDGETS = {
  INGEST_EXTRACT: 2000,
  /** 15 concepts' links passed 2000 and the JSON came back cut ("Sandboxes 101", 2026-12-09). */
  INGEST_LINK: 6000,
  VOICE_MEMORY: 500,
  VOICE_COMPRESS: 400,
  VOICE_SCORING: 4000,
  VOICE_CONSOLIDATION: 2000,
  VOICE_TEACH_SCORING: 2000,
  REVIEW_EVALUATE: 500,
  REVIEW_FALLBACK: 300,
  QUIZ_JUSTIFY: 400,
  EXPLORATION_SUMMARY: 2000,
  /**
   * Interview report, step A (src/lib/interview/call-reading.ts): per interviewer turn its kind, topic,
   * question, key and answer lines (about 70 tokens each, up to ~100 turns), plus the recognition repairs.
   */
  INTERVIEW_READING: 8000,
  /** Interview report, step C (src/lib/interview/report.ts): per scored question its judgement, plus claims, language, practice. */
  /** 6000 cut the JSON near 22,500 characters on 12- to 14-question calls (2026-12-09, three reports); 8000 is deepseek-chat's ceiling. */
  INTERVIEW_REPORT: 8000,
  /** Coding mock scorecard: six dimensions (complexity on its own) with quotes, moments, notes, next drills. */
  CODING_REPORT: 5000,
  RECALL_EVAL: 400,
  INSIGHTS: 1000,
  EVAL_GENERATE: 2000,
  EVAL_SUBMIT: 2000,
  SELF_EXPLANATION: 5,
  PLAYGROUND_TUTOR: 300,
  PLAYGROUND_HINT: 150,
  // Pipeline stages
  PIPELINE_SEGMENT: 2000,
  PIPELINE_CONTENT: 8192,
  PIPELINE_TRANSLATE: 8192,
  PIPELINE_QUIZZES: 2000,
  PIPELINE_ACTIVATE: 1500,
  PIPELINE_LANGUAGE_DETECT: 100,
  // Curriculum
  CURRICULUM_GENERATE: 4000,
} as const;

// ============================================================================
// PIPELINE
// ============================================================================

/** Total visible pipeline stages (quizzes run in background, invisible to user) */
export const PIPELINE_TOTAL_STAGES = 6;

/** Max concurrent LLM calls for section content generation */
export const PIPELINE_MAX_CONCURRENT = 5;

/** Max concurrent LLM calls for on-demand translations (lower to avoid rate limits) */
export const TRANSLATION_MAX_CONCURRENT = 3;

/** Polling interval for pipeline status (ms) */
export const PIPELINE_POLL_INTERVAL_MS = 3000;

// ============================================================================
// CONTENT TRUNCATION
// ============================================================================

/** Max chars to send to LLM for content analysis (~8K tokens) */
export const CONTENT_TRUNCATION_CHARS = 32_000;

/** Max chars for concept definitions in linking prompts */
export const DEFINITION_TRUNCATION_CHARS = 80;

// ============================================================================
// VOICE (Gemini Live)
// ============================================================================

/** Free tier voice limit shown to user (minutes) */
export const FREE_VOICE_MINUTES = 10;

/** Actual hard cutoff for free tier (seconds) — 2 extra minutes as grace */
export const FREE_VOICE_HARD_LIMIT_SECONDS = 720; // 12 min

/** Warning fires this many seconds before the *displayed* limit (FREE_VOICE_MINUTES) */
export const VOICE_TIME_WARNING_SECONDS = 120; // 2 min before the "10 min" mark

/** Gemini model for voice sessions */
export const GEMINI_VOICE_MODEL = 'gemini-2.5-flash-native-audio-preview-12-2025';

// ============================================================================
// VOICE COMPRESSION
// ============================================================================

/** Transcript buffer entries before triggering compression in fallback */
export const VOICE_COMPRESS_THRESHOLD = 80;

/** Recent turns to keep uncompressed in fallback context */
export const VOICE_FALLBACK_RECENT_TURNS = 40;
