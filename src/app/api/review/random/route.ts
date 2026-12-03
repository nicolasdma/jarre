import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { TABLES } from '@/lib/db/tables';
import { extractConceptName } from '@/lib/db/helpers';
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
export const GET = withAuth(async (request, { supabase, user }) => {
  try {
    // Determine which concepts to filter by
    const { searchParams } = new URL(request.url);
    const conceptsParam = searchParams.get('concepts');
    const excludeId = searchParams.get('exclude');
    const sectionId = searchParams.get('sectionId');

    let conceptIds: string[];

    if (conceptsParam) {
      // Scoped to specific concepts (from resource card)
      conceptIds = conceptsParam.split(',').filter(Boolean);
    } else {
      // Default: all concepts the user has studied
      const { data: progress } = await supabase
        .from(TABLES.conceptProgress)
        .select('concept_id')
        .eq('user_id', user.id);

      conceptIds = (progress || []).map((p) => p.concept_id);
    }

    if (conceptIds.length === 0) {
      return NextResponse.json({ empty: true, error: 'No hay conceptos para repasar.' });
    }

    // How many questions match: section-scoped (when a section is given)
    // and concept-scoped, counted at the same time.
    const countMatching = async (useSectionId: boolean) => {
      let cq = supabase
        .from(TABLES.questionBank)
        .select('*', { count: 'exact', head: true })
        .eq('is_active', true)
        .in('concept_id', conceptIds);

      if (useSectionId && sectionId) {
        cq = cq.eq('resource_section_id', sectionId);
      }
      if (excludeId) {
        cq = cq.neq('id', excludeId);
      }

      const { count } = await cq;
      return count;
    };

    // Fetch one random question among the `count` that match
    const fetchRandom = async (useSectionId: boolean, count: number | null) => {
      if (!count || count === 0) return null;

      const randomOffset = Math.floor(Math.random() * count);

      let qq = supabase
        .from(TABLES.questionBank)
        .select(`
          id,
          concept_id,
          question_text,
          expected_answer,
          type,
          difficulty,
          concepts!concept_id ( name )
        `)
        .eq('is_active', true)
        .in('concept_id', conceptIds);

      if (useSectionId && sectionId) {
        qq = qq.eq('resource_section_id', sectionId);
      }
      if (excludeId) {
        qq = qq.neq('id', excludeId);
      }

      const { data, error: qErr } = await qq
        .range(randomOffset, randomOffset)
        .single();

      if (qErr || !data) return null;
      return data;
    };

    // Try section-scoped first, then fall back to concept-scoped. Both counts
    // are read up front: a section without questions (most of them) no
    // longer waits for its own count before the fallback is counted.
    const [sectionCount, conceptCount] = await Promise.all([
      sectionId ? countMatching(true) : null,
      countMatching(false),
    ]);
    const question = sectionId
      ? (await fetchRandom(true, sectionCount)) ?? (await fetchRandom(false, conceptCount))
      : await fetchRandom(false, conceptCount);

    if (!question) {
      return NextResponse.json({ empty: true, error: 'No hay preguntas disponibles para estos conceptos.' });
    }

    const conceptName = extractConceptName(question.concepts, question.concept_id);

    return NextResponse.json({
      questionId: question.id,
      conceptId: question.concept_id,
      conceptName,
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
