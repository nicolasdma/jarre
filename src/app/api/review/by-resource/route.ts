import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { createLogger } from '@/lib/logger';

const log = createLogger('Review/ByResource');

/**
 * GET /api/review/by-resource?resourceId=ddia-ch5
 * Returns ALL active question_bank questions for concepts covered by a resource.
 * Questions are matched via resource_sections (concept_id) and ordered by concept + difficulty.
 */
export const GET = withAuth(async (request, { data }) => {
  try {
    const { searchParams } = new URL(request.url);
    const resourceId = searchParams.get('resourceId');

    if (!resourceId) {
      return NextResponse.json({ error: 'Missing resourceId' }, { status: 400 });
    }

    // One read: the resource's sections and every active question of their
    // concepts, by concept and difficulty.
    let lesson;
    try {
      lesson = await data.review.byResource(resourceId);
    } catch (error) {
      log.error('Error fetching sections:', error);
      return NextResponse.json({ error: 'Failed to fetch sections' }, { status: 500 });
    }
    const { sections, questions } = lesson;

    if (sections.length === 0) {
      return NextResponse.json({ questions: [] });
    }

    // Build a map: conceptId → sectionId for matching
    const conceptToSection: Record<string, string> = {};
    for (const s of sections) {
      conceptToSection[s.concept_id] = s.id;
    }

    const mapped = questions.map((q) => {
      return {
        questionId: q.id,
        conceptId: q.concept_id,
        conceptName: q.concept_name,
        sectionId: q.resource_section_id || conceptToSection[q.concept_id] || null,
        questionText: q.question_text,
        expectedAnswer: q.expected_answer,
        type: q.type,
        difficulty: q.difficulty,
      };
    });

    return NextResponse.json({ questions: mapped });
  } catch (error) {
    log.error('Unexpected error:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Internal server error' },
      { status: 500 }
    );
  }
});
