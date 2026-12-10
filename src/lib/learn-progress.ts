/**
 * Learn flow persistence — types and client-side save utility.
 *
 * SectionState captures per-concept phase + answers so users can resume
 * where they left off across devices.
 */

// ============================================================================
// Types
// ============================================================================

export interface SectionState {
  phase: 'pre-question' | 'content' | 'exercise' | 'post-test' | 'completed';
  preAnswer?: string;
  preAttempted: boolean;
  postScore?: number;
  postIsCorrect?: boolean;
  // v2: full post-test result for display on refresh
  postFeedback?: string;
  postExpectedAnswer?: string;
  postDimensionScores?: Record<string, number>;
  postReasoning?: string;
  // v3: confidence-based assessment
  postConfidence?: 1 | 2 | 3;
  // v4: self-explanation (pure text, no LLM)
  selfExplanation?: string;
  // v5: voice tutor completion gate
  voiceCompleted?: boolean;
}

export interface ReviewStepState {
  inlineAnswers: Record<string, { selectedOption: string; isCorrect: boolean; justification?: string }>;
  bankAnswers: Record<string, {
    userAnswer: string;
    score?: number;
    isCorrect?: boolean;
    feedback?: string;
    dimensionScores?: Record<string, number>;
  }>;
}

export interface PracticeEvalAnswer {
  questionId: string;
  userAnswer: string;
  score?: number;
  isCorrect?: boolean;
  feedback?: string;
  dimensionScores?: Record<string, number>;
  scaffoldLevel: 1 | 2 | 3;
}

export interface PracticeEvalState {
  answers: Record<string, PracticeEvalAnswer>;
  currentScaffoldLevel: 1 | 2 | 3;
}

/** The steps of /learn/[resourceId]. */
export type LearnStep = 'activate' | 'learn' | 'apply' | 'tutor' | 'interview' | 'coding';

/** The two modes of the Tutor step: practice with guidance, or the evaluation with a score. */
export type TutorMode = 'practice' | 'evaluate';

/**
 * Steps saved before the voice tutor and the evaluation became one Tutor step
 * (2026-12-10): progress rows, visited steps and old links still carry them.
 */
export type LegacyLearnStep = 'practice-eval' | 'evaluate';

const LEARN_STEPS: readonly string[] = ['activate', 'learn', 'apply', 'tutor', 'interview', 'coding'];

/**
 * A saved or linked step as today's step, with the Tutor mode an old value
 * implies: 'practice-eval' was the practice, 'evaluate' the evaluation.
 * Unknown values are null.
 */
export function normalizeLearnStep(value: string | null | undefined): { step: LearnStep; tutorMode?: TutorMode } | null {
  if (value === 'practice-eval') return { step: 'tutor', tutorMode: 'practice' };
  if (value === 'evaluate') return { step: 'tutor', tutorMode: 'evaluate' };
  return value && LEARN_STEPS.includes(value) ? { step: value as LearnStep } : null;
}

/** `?mode=` of the Tutor step; anything else (a drill mode, nothing) is no Tutor mode. */
export function tutorModeFromParam(value: string | null | undefined): TutorMode | null {
  return value === 'practice' || value === 'evaluate' ? value : null;
}

export interface LearnProgress {
  /** Rows saved before 2026-12-10 can hold a legacy step: read them through normalizeLearnStep. */
  currentStep: LearnStep | LegacyLearnStep;
  activeSection: number;
  completedSections: number[];
  /** Steps the user has visited at least once — persists even when navigating back */
  visitedSteps?: string[];
  /** Keyed by section UUID (resource_sections.id) */
  sectionState: Record<string, SectionState>;
  reviewState?: ReviewStepState;
  practiceEvalState?: PracticeEvalState;
}

// ============================================================================
// Client-side save (fire-and-forget)
// ============================================================================

/**
 * Persists learn progress to the server. Debounced (1s) fire-and-forget:
 * rapid state changes coalesce into a single POST.
 *
 * Leaving the page (closing the tab, a full navigation) used to drop the last
 * second of progress: the debounce timer never fired, or the POST in flight was
 * cancelled ("Failed to fetch"). A pending save is now sent on pagehide, and
 * the request is `keepalive` so it outlives the page (bodies over the 64 kB
 * keepalive quota go as a normal request).
 */
let _saveTimer: ReturnType<typeof setTimeout> | null = null;
let _pendingSave: (() => void) | null = null;
let _flushOnHide = false;

const KEEPALIVE_MAX_BYTES = 60_000;

function postProgress(body: string): void {
  fetch('/api/learn/progress', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: body.length < KEEPALIVE_MAX_BYTES,
  }).catch((err) => {
    console.error('[Learn/Progress] Failed to save:', err);
  });
}

function flushPendingSave(): void {
  if (!_saveTimer) return;
  clearTimeout(_saveTimer);
  _saveTimer = null;
  const send = _pendingSave;
  _pendingSave = null;
  send?.();
}

/**
 * The last progress this page saved, per lesson. Going back to the lesson
 * from the feed or the library (browser back) reuses the page the router
 * cached when the lesson was first opened, whose server progress is from
 * then: the lesson reopened on the section it had at that time. What this
 * page saved since is newer than any server copy it loaded, so the lesson
 * starts from it (learn-flow.tsx). Lost on a reload, when the server copy is
 * current again.
 */
const _latest = new Map<string, LearnProgress>();

export function latestLearnProgress(resourceId: string): LearnProgress | undefined {
  return _latest.get(resourceId);
}

export function saveLearnProgress(
  resourceId: string,
  progress: LearnProgress
): void {
  _latest.set(resourceId, progress);
  if (!_flushOnHide && typeof window !== 'undefined') {
    _flushOnHide = true;
    window.addEventListener('pagehide', flushPendingSave);
  }
  if (_saveTimer) clearTimeout(_saveTimer);
  const body = JSON.stringify({ resourceId, ...progress });
  _pendingSave = () => postProgress(body);
  _saveTimer = setTimeout(() => {
    _saveTimer = null;
    const send = _pendingSave;
    _pendingSave = null;
    send?.();
  }, 1000);
}
