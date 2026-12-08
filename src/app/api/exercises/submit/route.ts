import { withAuth } from '@/lib/api/middleware';
import { jsonOk, badRequest } from '@/lib/api/errors';
import { createLogger } from '@/lib/logger';

const log = createLogger('Exercises/Submit');

/**
 * POST /api/exercises/submit
 * Records an exercise result.
 */
export const POST = withAuth(async (request, { data }) => {
  const body = await request.json();
  const { exerciseId, exerciseType, conceptId, sectionId, score, isCorrect, details, timeSpentSeconds } = body;

  if (!exerciseId || !exerciseType || score == null) {
    throw badRequest('Missing required fields');
  }

  let attemptNumber: number;
  try {
    ({ attempt_number: attemptNumber } = await data.progress.submitExercise({
      exercise_id: exerciseId,
      exercise_type: exerciseType,
      section_id: sectionId ?? null,
      concept_id: conceptId ?? null,
      score,
      is_correct: isCorrect,
      details: details ?? {},
      time_spent_seconds: timeSpentSeconds ?? null,
    }));
  } catch (error) {
    log.error('Failed to save exercise result:', error);
    return jsonOk({ ok: false, error: (error as Error).message }, 500);
  }

  log.info(`Exercise ${exerciseId}: score=${score}, attempt=${attemptNumber}, time=${timeSpentSeconds}s`);
  return jsonOk({ ok: true, attemptNumber });
});
