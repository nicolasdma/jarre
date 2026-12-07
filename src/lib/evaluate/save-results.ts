/**
 * Jarre - Shared Evaluation Results Saving
 *
 * Used by the text evaluation (/api/evaluate/submit) and the voice one
 * (/api/evaluate/voice-score).
 *
 * Decides here, with the rules of src/lib/mastery.ts, which concepts each
 * answer advances, and hands everything to `data.evaluations.save`, which
 * stores it in one transaction: evaluation, questions, responses, mastery and
 * its history, review enrollment, profile count, XP and consumption log.
 */

import { getSession } from '@/auth/session';
import type { DataAccess } from '@/data';
import type { EvaluationToSave, MasteryLevel, QuestionToSave, SavedEvaluation } from '@/data/ports/evaluations';
import { computeNewLevelFromEvaluation } from '@/lib/mastery';
import { createLogger } from '@/lib/logger';
import type { EvaluationType, MasteryTriggerType } from '@/types';
import type { EvaluateAnswersResponse } from '@/lib/llm/schemas';

const log = createLogger('Evaluate/SaveResults');

/** Score under which an answer at level 0 only records that the concept was evaluated. */
const TOUCH_BELOW = 60;

// Every evaluation type the schema stores (checked against it by the type);
// an answer of any other type is not saved, as Postgres refused it.
const EVALUATION_TYPES: Record<QuestionToSave['type'], true> = {
  explanation: true,
  scenario: true,
  error_detection: true,
  connection: true,
  tradeoff: true,
  design: true,
};

export function isEvaluationType(type: string): type is QuestionToSave['type'] {
  return Object.prototype.hasOwnProperty.call(EVALUATION_TYPES, type);
}

// ============================================================================
// Types
// ============================================================================

interface QuestionInput {
  conceptId?: string;
  conceptName?: string;
  type: string;
  question: string;
  userAnswer: string;
}

interface SaveEvaluationInput {
  resourceId: string;
  parsed: EvaluateAnswersResponse;
  questions: QuestionInput[];
  predictedScore?: number | null;
  promptVersion: string;
  evalMethod: 'text' | 'voice';
  voiceSessionId?: string | null;
  triggerType?: MasteryTriggerType;
}

/**
 * How /api/evaluate/voice-score (front E) still calls this until that front
 * converts it: the old client and the user id, both unused. The data then
 * comes from the request's session. Delete at the integration, once every
 * caller passes `data`.
 */
interface UnconvertedCaller {
  data?: undefined;
  supabase: unknown;
  userId: string;
}

type SaveEvaluationParams = SaveEvaluationInput & ({ data: DataAccess } | UnconvertedCaller);

interface SaveEvaluationResult {
  evaluationId: string | null;
  saved: boolean;
  xp: SavedEvaluation['xp'];
}

// ============================================================================
// Concept names
// ============================================================================

/**
 * The id of the resource concept a name refers to: an exact match
 * (case-insensitive, trimmed) first, then one name containing the other.
 * Null if none matches.
 */
export function resolveConceptId(
  concepts: readonly { id: string; name: string }[],
  conceptName?: string,
): string | null {
  const wanted = conceptName?.trim().toLowerCase();
  if (!wanted) return null;
  const exact = concepts.find((c) => c.name.trim().toLowerCase() === wanted);
  if (exact) return exact.id;
  const partial = concepts.find((c) => {
    const name = c.name.trim().toLowerCase();
    return name.includes(wanted) || wanted.includes(name);
  });
  return partial?.id ?? null;
}

// ============================================================================
// Mastery decisions
// ============================================================================

/**
 * The level changes and the level-0 touches the answers produce, question by
 * question: a later answer about the same concept starts from the level the
 * earlier one left (what the sequential reads and writes did).
 */
export function decideMastery(
  answers: readonly { conceptId: string; type: EvaluationType; score: number }[],
  startLevels: Readonly<Record<string, MasteryLevel>>,
): Pick<EvaluationToSave, 'mastery' | 'touch'> {
  const levels = new Map(Object.entries(startLevels));
  const mastery: EvaluationToSave['mastery'] = [];
  const touch: string[] = [];
  for (const answer of answers) {
    const from = levels.get(answer.conceptId) ?? '0';
    const current = Number(from);
    const next = computeNewLevelFromEvaluation(current, answer.type, answer.score);
    if (next > current) {
      const to = String(next) as MasteryLevel;
      mastery.push({ concept_id: answer.conceptId, from, to, score: answer.score });
      levels.set(answer.conceptId, to);
    } else if (current === 0 && answer.score < TOUCH_BELOW) {
      touch.push(answer.conceptId);
    }
  }
  return { mastery, touch };
}

// ============================================================================
// Main Function
// ============================================================================

export async function saveEvaluationResults(params: SaveEvaluationParams): Promise<SaveEvaluationResult> {
  const data = params.data ?? (await getSession()).data;
  return save(data, params);
}

async function save(
  data: DataAccess,
  {
    resourceId,
    parsed,
    questions,
    predictedScore,
    promptVersion,
    evalMethod,
    voiceSessionId,
    triggerType = 'evaluation',
  }: SaveEvaluationInput,
): Promise<SaveEvaluationResult> {
  try {
    const provided = questions.map((q) => q.conceptId).filter((id): id is string => !!id);
    const context = await data.evaluations.saveContext(resourceId, provided);

    const toSave: QuestionToSave[] = [];
    const answers: { conceptId: string; type: EvaluationType; score: number }[] = [];
    questions.forEach((q, i) => {
      const r = parsed.responses.find((res) => res.questionIndex === i) || parsed.responses[i];
      const conceptId = q.conceptId || resolveConceptId(context.concepts, q.conceptName);
      if (!conceptId) {
        if (r && q.conceptName) log.warn(`Could not resolve conceptId for "${q.conceptName}" in resource ${resourceId}`);
        return;
      }
      if (!isEvaluationType(q.type)) {
        log.warn(`Unknown evaluation type "${q.type}": question not saved`);
        return;
      }
      toSave.push({
        concept_id: conceptId,
        type: q.type,
        question: q.question,
        ...(r
          ? { response: { user_answer: q.userAnswer, is_correct: r.isCorrect, score: r.score, feedback: r.feedback } }
          : {}),
      });
      if (r) answers.push({ conceptId, type: q.type, score: r.score });
    });

    const saved = await data.evaluations.save({
      resource_id: resourceId,
      overall_score: parsed.overallScore,
      predicted_score: predictedScore ?? null,
      prompt_version: promptVersion,
      eval_method: evalMethod,
      voice_session_id: voiceSessionId ?? null,
      trigger_type: triggerType,
      questions: toSave,
      ...decideMastery(answers, context.levels),
    });

    return { evaluationId: saved.evaluation_id, saved: true, xp: saved.xp };
  } catch (error) {
    log.error('Error saving evaluation:', error);
    return { evaluationId: null, saved: false, xp: null };
  }
}
