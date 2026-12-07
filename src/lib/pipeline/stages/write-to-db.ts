/**
 * Pipeline Stage 7: Write to Database
 *
 * Persists all pipeline outputs through `data.pipeline.writeCourse`:
 * - resources (with activate_data, created_by)
 * - resource_concepts
 * - resource_sections
 * - inline_quizzes
 * - video_segments
 *
 * Content is written by the server (the pipeline runs on its own after the
 * request), in batches the adapter cuts.
 */

import { createLogger } from '@/lib/logger';
import type { DataAccess } from '@/data';
import type {
  ContentOutput,
  QuizOutput,
  VideoMapOutput,
  ConceptOutput,
  ResolveOutput,
  WriteOutput,
} from '../types';

const log = createLogger('Pipeline:WriteDB');

function generateResourceId(resolve: ResolveOutput, userId: string): string {
  if ((resolve.sourceType ?? 'youtube') === 'pdf') {
    const baseId = resolve.sourceId || resolve.videoId;
    return `${baseId}-${userId.slice(0, 8)}`;
  }
  return `yt-${resolve.videoId}-${userId.slice(0, 8)}`;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);
}

/**
 * Stage: Write all pipeline outputs to the database.
 * Quizzes are optional — they may be generated later in background.
 */
export async function writeToDb(params: {
  data: DataAccess;
  resolve: ResolveOutput;
  content: ContentOutput;
  quizzes?: QuizOutput;
  videoMap: VideoMapOutput;
  concepts: ConceptOutput;
  userId: string;
  title?: string;
  resourceIdOverride?: string;
}): Promise<WriteOutput> {
  const {
    data,
    resolve,
    content,
    quizzes,
    videoMap,
    concepts,
    userId,
    title,
    resourceIdOverride,
  } = params;
  const sourceType = resolve.sourceType ?? 'youtube';
  const sourceUrl = resolve.sourceUrl || (sourceType === 'youtube' ? `https://www.youtube.com/watch?v=${resolve.videoId}` : null);
  const resourceId = resourceIdOverride || generateResourceId(resolve, userId);

  log.info(`Writing resource ${resourceId} to database...`);

  const written = await data.pipeline.writeCourse({
    resourceId,
    requireExisting: !!resourceIdOverride,
    userId,
    title: title || resolve.title,
    sourceTitle: resolve.title,
    sourceUrl,
    newType: sourceType === 'pdf' ? 'paper' : 'lecture',
    activateData: content.activateData,
    linkedConceptIds: concepts.concepts.filter((concept) => !concept.isNew).map((concept) => concept.id),
    resourceConcepts: concepts.resourceConcepts.map((rc) => ({
      concept_id: rc.conceptId,
      is_prerequisite: rc.isPrerequisite,
    })),
    // Every section MUST have a concept — without it, evaluation/mastery/voice tutor can't function.
    // The linked curriculum concept if it exists, else one is created for the section.
    sections: content.sections.map((section) => ({
      title: section.title,
      concept_name: section.conceptName || section.title,
      concept_slug: section.conceptSlug || slugify(section.title),
      candidate_concept_id:
        concepts.concepts.find(
          (c) =>
            c.name.toLowerCase() === section.conceptName.toLowerCase() ||
            c.slug === section.conceptSlug,
        )?.id ?? null,
      content_markdown: section.contentMarkdown,
      content_original: section.contentOriginal ?? null,
      start_page: section.startPage ?? null,
      end_page: section.endPage ?? null,
    })),
    quizzes: (quizzes?.quizzesBySection ?? []).map((sectionQuizzes) => ({
      sectionTitle: sectionQuizzes.sectionTitle,
      rows: sectionQuizzes.quizzes.map((quiz) => ({
        position_after_heading: quiz.positionAfterHeading,
        sort_order: quiz.sortOrder,
        format: quiz.format,
        question_text: quiz.questionText,
        options: quiz.options,
        correct_answer: quiz.correctAnswer,
        explanation: quiz.explanation,
        justification_hint: quiz.justificationHint || null,
      })),
    })),
    videoSegments: videoMap.segmentsBySection.map((sectionSegments) => ({
      sectionTitle: sectionSegments.sectionTitle,
      rows: sectionSegments.segments.map((segment) => ({
        position_after_heading: segment.positionAfterHeading,
        sort_order: segment.sortOrder,
        youtube_video_id: segment.youtubeVideoId,
        start_seconds: segment.startSeconds,
        end_seconds: segment.endSeconds,
        label: segment.label,
      })),
    })),
  });

  for (const sectionTitle of written.unmatchedSectionTitles) {
    log.warn(`No section ID for quizzes or video segments: "${sectionTitle}"`);
  }

  log.info(
    `Written: resource=${resourceId}, sections=${written.sectionsCreated}, quizzes=${written.quizzesCreated}, videoSegments=${written.videoSegmentsCreated}, concepts=${concepts.concepts.length}`,
  );

  // Keep pipeline-generated courses visible in the reactive knowledge system
  // (Mi Sistema), same integration path as "Agregar recurso".
  try {
    await data.userResources.syncFromCourse(userId, resourceId);
  } catch (error) {
    log.warn(`Failed to sync user resource mirror for ${resourceId}: ${(error as Error).message}`);
  }

  return {
    resourceId,
    sectionsCreated: written.sectionsCreated,
    quizzesCreated: written.quizzesCreated,
    videoSegmentsCreated: written.videoSegmentsCreated,
    conceptsLinked: concepts.concepts.length,
  };
}
