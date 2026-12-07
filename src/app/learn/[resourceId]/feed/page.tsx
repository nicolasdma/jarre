import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getSession } from '@/auth/session';
import { toPracticeDrill } from '@/lib/lessons/drills';
import { buildFeedGraph, type GraphCardRow, type GraphConceptRow, type GraphQuizRow } from '@/lib/feed/feed-graph';
import { Feed } from '@/components/feed/feed';
import { lessonVideos } from '@/lib/feed/lesson-videos';

interface PageProps {
  params: Promise<{ resourceId: string }>;
}

export const metadata: Metadata = {
  title: 'Feed — Jarre',
  description: 'Un feed con lo de la lección.',
  robots: { index: false, follow: false },
};

/**
 * Feed mode: a presentation layer over the lesson's existing content. Reads
 * it in one call (`data.content.feed`: the taught concepts, sections, drills
 * with their audio URLs, active quizzes and the taught concepts' recall
 * cards), builds the feed graph, and hands it to the client scroller. No new
 * content, no writes.
 */
export default async function FeedPage({ params }: PageProps) {
  const { resourceId } = await params;
  const { data, user } = await getSession();
  if (!user) redirect(`/login?redirect=/learn/${resourceId}/feed`);

  const feed = await data.content.feed(resourceId);
  if (!feed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-j-bg">
        <p className="text-j-warm">Recurso no encontrado</p>
      </div>
    );
  }

  const sectionByConcept = new Map<string, { markdown: string; sortOrder: number }>();
  const conceptBySection = new Map<string, string>();
  feed.sections.forEach((s, i) => {
    if (s.concept_id) {
      sectionByConcept.set(s.concept_id, { markdown: s.content_markdown, sortOrder: s.sort_order ?? i });
      conceptBySection.set(s.id, s.concept_id);
    }
  });

  const concepts: GraphConceptRow[] = feed.taught.map((c, i) => ({
    id: c.id,
    name: c.name,
    definition: c.canonical_definition,
    sortOrder: sectionByConcept.get(c.id)?.sortOrder ?? i,
    sectionMarkdown: sectionByConcept.get(c.id)?.markdown ?? null,
  }));

  const quizzes: GraphQuizRow[] = feed.quizzes.map((q) => ({
    id: q.id,
    conceptId: conceptBySection.get(q.section_id) ?? null,
    format: q.format === 'tf' ? 'tf' : 'mc',
    question: q.question_text,
    options: Array.isArray(q.options) ? (q.options as { label: string; text: string }[]) : null,
    correctAnswer: q.correct_answer,
    explanation: q.explanation,
  }));

  const cards: GraphCardRow[] = feed.cards
    .map((c) => {
      const front = (c.front_content ?? {}) as { prompt?: unknown };
      const back = (c.back_content ?? {}) as { definition?: unknown };
      const prompt = typeof front.prompt === 'string' ? front.prompt : '';
      const answer = typeof back.definition === 'string' ? back.definition : '';
      return { id: c.id, conceptId: c.concept_id, prompt, answer };
    })
    .filter((c) => c.prompt && c.answer);

  const day = new Date().toISOString().slice(0, 10);
  const graph = buildFeedGraph({
    resourceId,
    concepts,
    quizzes,
    cards,
    drills: feed.drillRows.map(toPracticeDrill),
    interview: feed.interview,
    videos: lessonVideos(resourceId, day),
  });

  if (graph.concepts.length === 0) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-j-bg px-6 text-center">
        <p className="text-j-text-secondary">Esta lección todavía no tiene contenido para el feed.</p>
      </div>
    );
  }

  return <Feed graph={graph} day={day} resignAudio />;
}
