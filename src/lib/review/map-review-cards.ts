import type { ReviewCard, ReviewQuestion } from '@/data/ports/review';
import type { Row } from '@/data/types';
import type { UnifiedReviewCard } from '@/types';

/** What a mapper reads of the schedule row. */
export type ScheduleSummary = Pick<Row<'review_schedule'>, 'id' | 'streak' | 'repetition_count'> &
  Partial<Pick<Row<'review_schedule'>, 'fsrs_state'>>;

/** A mastery level as stored ('0' to '4') to the number the logic uses. */
export function masteryLevelNumber(level: string | null | undefined): number {
  if (!level) return 0;
  const parsed = parseInt(level, 10);
  return isNaN(parsed) ? 0 : parsed;
}

// ---------------------------------------------------------------------------
// Mappers: rows -> UnifiedReviewCard
// ---------------------------------------------------------------------------

export function mapQuestionToUnifiedCard(schedule: ScheduleSummary, question: ReviewQuestion): UnifiedReviewCard {
  const options = question.options as { label: string; text: string }[] | null;
  return {
    id: schedule.id,
    source: 'question',
    sourceId: question.id,
    conceptId: question.concept_id,
    conceptName: question.concept_name,
    cardType: question.type,
    format: question.format || 'open',
    difficulty: question.difficulty as 1 | 2 | 3,
    content: {
      questionText: question.question_text,
      expectedAnswer: question.expected_answer,
    },
    fsrsState: schedule.fsrs_state ?? 0,
    streak: schedule.streak,
    reps: schedule.repetition_count,
    ...(options && { options }),
    ...(question.correct_answer && { correctAnswer: question.correct_answer }),
    ...(question.explanation && { explanation: question.explanation }),
  };
}

export function mapConceptCardToUnifiedCard(schedule: ScheduleSummary, card: ReviewCard): UnifiedReviewCard {
  const front = card.front_content as Record<string, unknown>;
  const back = card.back_content as Record<string, unknown>;

  return {
    id: schedule.id,
    source: 'card',
    sourceId: card.id,
    conceptId: card.concept_id,
    conceptName: card.concept_name,
    cardType: card.card_type,
    format: card.card_type,
    difficulty: card.difficulty as 1 | 2 | 3,
    content: front,
    back: back,
    fsrsState: schedule.fsrs_state ?? 0,
    streak: schedule.streak,
    reps: schedule.repetition_count,
    ...(front.options ? { options: front.options as { label: string; text: string }[] } : {}),
    ...(back.correct ? { correctAnswer: back.correct as string } : {}),
    ...(back.explanation ? { explanation: back.explanation as string } : {}),
  };
}
