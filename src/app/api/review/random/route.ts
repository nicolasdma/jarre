import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { createLogger } from '@/lib/logger';

const log = createLogger('Review/Random');

/**
 * GET /api/review/random?concepts=id1,id2,id3&sectionId=uuid
 * Returns a random question from the question bank.
 * If `sectionId` is provided, tries section-scoped questions first,
 * then falls back to concept-scoped questions.
 * If `concepts` param is provided, scopes to those concept IDs.
 * Otherwise, scopes to concepts the user has studied (concept_progress).
 *
 * Having no question is a normal state (most lesson sections have none), not an
 * error: it answers 200 `{ empty: true, error }` so the browser does not log a
 * failed request on every section the learner opens.
 */
export const GET = withAuth(async (request, { data }) => {
  try {
    const { searchParams } = new URL(request.url);
    const conceptsParam = searchParams.get('concepts');
    const excludeId = searchParams.get('exclude');
    const sectionId = searchParams.get('sectionId');

    // Scoped to specific concepts (from resource card), or by default (null)
    // all concepts the user has studied.
    const conceptIds = conceptsParam ? conceptsParam.split(',').filter(Boolean) : null;

    if (conceptIds && conceptIds.length === 0) {
      return NextResponse.json({ empty: true, error: 'No hay conceptos para repasar.' });
    }

    // One read: a random active question of the section first (when given),
    // then of the concepts.
    const result = await data.review.random({
      conceptIds,
      sectionId: sectionId || null,
      excludeId: excludeId || null,
      pick: Math.random(),
    });

    if (result.kind === 'no_concepts') {
      return NextResponse.json({ empty: true, error: 'No hay conceptos para repasar.' });
    }
    if (result.kind === 'no_question') {
      return NextResponse.json({ empty: true, error: 'No hay preguntas disponibles para estos conceptos.' });
    }

    const { question } = result;
    return NextResponse.json({
      questionId: question.id,
      conceptId: question.concept_id,
      conceptName: question.concept_name,
      questionText: question.question_text,
      expectedAnswer: question.expected_answer,
      type: question.type,
      difficulty: question.difficulty,
    });
  } catch (error) {
    log.error('Unexpected error:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Internal server error' },
      { status: 500 }
    );
  }
});
