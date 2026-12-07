/**
 * Jarre - Pipeline Orchestrator
 *
 * Executes the 6-stage pipeline:
 *   resolve → segment → content → [video_map ‖ concepts] → write_db → COMPLETED
 * Quizzes are generated in background after write_db marks completed.
 * Supports resume: if a stage is already completed, it's skipped.
 *
 * The job and its stage outputs live behind `data.pipeline`. The pipeline runs
 * for minutes after the request that started it, so it only calls the
 * server's methods of the port, which name the user.
 */

import { createLogger } from '@/lib/logger';
import type { DataAccess } from '@/data';
import type { JobPatch, StageOutputName } from '@/data/ports/pipeline';
import { PIPELINE_TOTAL_STAGES } from '@/lib/constants';
import { logTokenUsage } from '@/lib/db/token-usage';
import { extractYouTubeVideoId, resolveYouTube } from './stages/resolve-youtube';
import { resolvePdf } from './stages/resolve-pdf';
import { segmentContent } from './stages/segment-content';
import { generateSections } from './stages/generate-sections';
import { generateQuizzes } from './stages/generate-quizzes';
import { mapVideoSegments } from './stages/map-video-segments';
import { linkConceptsStage } from './stages/link-concepts';
import { writeToDb } from './stages/write-to-db';
import { detectPipelineSourceType } from '@/lib/utils/resource-url';
import type {
  PipelineConfig,
  PipelineData,
  PipelineStage,
  PipelineStatus,
  ContentOutput,
} from './types';

const log = createLogger('Pipeline');
const CACHE_LOOKBACK_JOBS = 8;

const STAGE_ORDER: PipelineStage[] = [
  'resolve',
  'segment',
  'content',
  'video_map',
  'concepts',
  'write_db',
];

/**
 * Update pipeline job status. A failure is logged, never thrown: the job's
 * state must not stop the pipeline.
 */
async function updateJob(data: DataAccess, jobId: string, update: JobPatch): Promise<void> {
  try {
    await data.pipeline.updateJob(jobId, update);
  } catch (error) {
    log.error(`Failed to update job ${jobId}: ${(error as Error).message}`);
  }
}

/** Keep the output of a stage for resuming. A failure is logged, never thrown. */
async function saveOutput(data: DataAccess, jobId: string, stage: StageOutputName, value: unknown): Promise<void> {
  try {
    await data.pipeline.saveStageOutput(jobId, stage, value);
  } catch (error) {
    log.error(`Failed to save the ${stage} output of job ${jobId}: ${(error as Error).message}`);
  }
}

/**
 * Reuse resolve/segment outputs from recent completed jobs of the same video.
 */
async function loadResolveSegmentCache(params: {
  data: DataAccess;
  jobId: string;
  videoId: string;
}): Promise<{
  resolve?: PipelineData['resolve'];
  segment?: PipelineData['segment'];
} | null> {
  const { data, jobId, videoId } = params;

  let candidates: string[];
  try {
    candidates = await data.pipeline.completedJobsForVideo(videoId, { excludeJobId: jobId, limit: CACHE_LOOKBACK_JOBS });
  } catch (error) {
    log.warn(`Resolve/segment cache lookup failed for ${videoId}: ${(error as Error).message}`);
    return null;
  }

  for (const candidate of candidates) {
    const cachedResolve = (await data.pipeline.stageOutput(candidate, 'resolve')) as PipelineData['resolve'] | null;
    if (!cachedResolve?.videoId || cachedResolve.videoId !== videoId) continue;
    const cachedSegment = (await data.pipeline.stageOutput(candidate, 'segment')) as PipelineData['segment'] | null;
    if (!cachedSegment?.sections?.length) continue;

    log.info(
      `Cache hit for video ${videoId}: reusing resolve/segment from job ${candidate}`,
    );
    return { resolve: cachedResolve, segment: cachedSegment };
  }

  return null;
}

/**
 * Start a new pipeline job. Creates the job record and launches execution.
 * Returns the job ID immediately (fire-and-forget execution).
 */
export async function startPipeline(data: DataAccess, config: PipelineConfig): Promise<string> {
  try {
    await data.pipeline.createJob({
      id: config.jobId,
      user_id: config.userId,
      url: config.url,
      title: config.title || null,
      language: config.targetLanguage,
      total_stages: PIPELINE_TOTAL_STAGES,
    });
  } catch (error) {
    throw new Error(`Failed to create pipeline job: ${(error as Error).message}`);
  }

  // Fire-and-forget: execute pipeline asynchronously
  executePipeline(data, config.jobId, config).catch((err) => {
    log.error(`Pipeline ${config.jobId} failed unexpectedly:`, (err as Error).message);
  });

  return config.jobId;
}

/**
 * Current status of one of the signed-in user's jobs; null if it is not theirs.
 */
export async function getPipelineStatus(
  data: DataAccess,
  jobId: string,
): Promise<PipelineStatus | null> {
  const job = await data.pipeline.job(jobId);
  if (!job) return null;

  return {
    jobId: job.id,
    status: job.status as PipelineStatus['status'],
    currentStage: job.current_stage as PipelineStatus['currentStage'],
    stagesCompleted: job.stages_completed ?? 0,
    totalStages: job.total_stages ?? PIPELINE_TOTAL_STAGES,
    resourceId: job.resource_id,
    error: job.error,
    failedStage: job.failed_stage,
  };
}

/**
 * Generate quizzes and write them directly to inline_quizzes.
 * Runs as fire-and-forget after the pipeline marks completed.
 */
async function generateAndWriteQuizzes(
  data: DataAccess,
  jobId: string,
  content: ContentOutput,
  resourceId: string,
  targetLanguage: string,
  userId: string,
  apiKey?: string,
): Promise<void> {
  try {
    log.info(`[${jobId}] Background: Generating quizzes...`);
    const { output: quizzes, tokensUsed } = await generateQuizzes(content, targetLanguage, apiKey);

    // Section title → ID
    let sections: { id: string; section_title: string }[];
    try {
      sections = await data.pipeline.courseSectionIds(resourceId);
    } catch (error) {
      log.error(`[${jobId}] Background: Failed to fetch sections: ${(error as Error).message}`);
      return;
    }

    const sectionIdMap = new Map(sections.map((s) => [s.section_title, s.id]));

    const quizRows = [];
    for (const sectionQuizzes of quizzes.quizzesBySection) {
      const sectionId = sectionIdMap.get(sectionQuizzes.sectionTitle);
      if (!sectionId) {
        log.warn(`[${jobId}] Background: No section ID for quizzes: "${sectionQuizzes.sectionTitle}"`);
        continue;
      }

      for (const quiz of sectionQuizzes.quizzes) {
        quizRows.push({
          section_id: sectionId,
          position_after_heading: quiz.positionAfterHeading,
          sort_order: quiz.sortOrder,
          format: quiz.format,
          question_text: quiz.questionText,
          options: quiz.options,
          correct_answer: quiz.correctAnswer,
          explanation: quiz.explanation,
          justification_hint: quiz.justificationHint || null,
        });
      }
    }

    const quizzesCreated = await data.pipeline.insertQuizzes(resourceId, quizRows);

    // Keep the quizzes output (for resume idempotency) and add their tokens
    await saveOutput(data, jobId, 'quizzes', quizzes);
    const job = await data.pipeline.jobOf(jobId);
    const currentTokensUsed = typeof job?.tokens_used === 'number' ? job.tokens_used : 0;
    await updateJob(data, jobId, { tokens_used: currentTokensUsed + tokensUsed });

    // Log token usage (fire-and-forget)
    logTokenUsage({
      userId,
      category: 'pipeline-quizzes',
      tokens: tokensUsed,
    }).catch(() => {});

    log.info(`[${jobId}] Background: ${quizzesCreated} quizzes created for ${resourceId}`);
  } catch (error) {
    log.error(`[${jobId}] Background quiz generation failed: ${(error as Error).message}`);
  }
}

/**
 * Execute the full pipeline.
 * Stages 4-5 (video_map + concepts) run in parallel.
 * After write_db marks completed, quizzes generate in background.
 */
async function executePipeline(
  db: DataAccess,
  jobId: string,
  config: PipelineConfig,
): Promise<void> {
  // Load existing state for resume
  const [job, savedOutputs] = await Promise.all([
    db.pipeline.jobOf(jobId),
    db.pipeline.stageOutputs(jobId),
  ]);

  const data: PipelineData = {};
  let totalTokens = 0;
  let stagesCompleted = job?.stages_completed || 0;

  // Restore previously completed stages
  if (savedOutputs.resolve) data.resolve = savedOutputs.resolve as PipelineData['resolve'];
  if (savedOutputs.segment) data.segment = savedOutputs.segment as PipelineData['segment'];
  if (savedOutputs.content) data.content = savedOutputs.content as PipelineData['content'];
  if (savedOutputs.videoMap) data.videoMap = savedOutputs.videoMap as PipelineData['videoMap'];
  if (savedOutputs.concepts) data.concepts = savedOutputs.concepts as PipelineData['concepts'];

  await updateJob(db, jobId, { status: 'processing' });

  try {
    const sourceType = detectPipelineSourceType(config.url);
    if (sourceType === 'unsupported') {
      throw new Error('Unsupported source URL. Use a YouTube or direct PDF link.');
    }

    // Warm cache for repeated generations of the same video (resolve + segment).
    const requestedVideoId = sourceType === 'youtube' ? extractYouTubeVideoId(config.url) : null;
    if (!data.resolve && requestedVideoId) {
      const cached = await loadResolveSegmentCache({
        data: db,
        jobId,
        videoId: requestedVideoId,
      });

      if (cached?.resolve) {
        data.resolve = cached.resolve;
        stagesCompleted = Math.max(stagesCompleted, 1);
      }
      if (cached?.segment) {
        data.segment = cached.segment;
        stagesCompleted = Math.max(stagesCompleted, 2);
      }

      if (cached?.resolve) {
        const cachedResolve = cached.resolve;
        await saveOutput(db, jobId, 'resolve', cachedResolve);
        if (data.segment) await saveOutput(db, jobId, 'segment', data.segment);
        await updateJob(db, jobId, {
          video_id: cachedResolve.videoId,
          title: config.title || cachedResolve.title,
          language: cachedResolve.language,
          stages_completed: stagesCompleted,
        });
      }
    }

    // Stage 1: Resolve YouTube
    if (!data.resolve) {
      await updateJob(db, jobId, { current_stage: 'resolve' });
      log.info(`[${jobId}] Stage 1/${PIPELINE_TOTAL_STAGES}: Resolving source...`);

      data.resolve = sourceType === 'youtube'
        ? await resolveYouTube(config.url)
        : await resolvePdf(config.url, config.title);
      stagesCompleted++;

      await saveOutput(db, jobId, 'resolve', data.resolve);
      await updateJob(db, jobId, {
        stages_completed: stagesCompleted,
        video_id: sourceType === 'youtube' ? data.resolve.videoId : null,
        title: config.title || data.resolve.title,
        language: data.resolve.language,
      });
    }

    // Stage 2: Segment
    if (!data.segment) {
      await updateJob(db, jobId, { current_stage: 'segment' });
      log.info(`[${jobId}] Stage 2/${PIPELINE_TOTAL_STAGES}: Segmenting content...`);

      const { output, tokensUsed } = await segmentContent(
        data.resolve,
        data.resolve.sourceType ?? 'youtube',
        config.deepseekApiKey,
      );
      data.segment = output;
      totalTokens += tokensUsed;
      stagesCompleted++;

      await saveOutput(db, jobId, 'segment', data.segment);
      await updateJob(db, jobId, {
        stages_completed: stagesCompleted,
        tokens_used: totalTokens,
      });
    }

    // Stage 3: Generate Content (Fast Mode: direct target language, no translation stage)
    if (!data.content) {
      await updateJob(db, jobId, { current_stage: 'content' });
      log.info(`[${jobId}] Stage 3/${PIPELINE_TOTAL_STAGES}: Generating section content...`);

      const videoTitle = config.title || data.resolve.title;
      const targetLang = config.targetLanguage;
      if (data.resolve.language !== targetLang) {
        log.info(
          `[${jobId}] Fast mode: generating content directly in ${targetLang} from ${data.resolve.language} transcript`,
        );
      }

      const { output: finalContent, tokensUsed: contentTokens } = await generateSections(
        data.segment,
        videoTitle,
        targetLang,
        config.deepseekApiKey,
        {
          sourceType: data.resolve.sourceType ?? 'youtube',
          sourceLanguage: data.resolve.language,
        },
      );
      totalTokens += contentTokens;

      data.content = finalContent;
      stagesCompleted++;

      await saveOutput(db, jobId, 'content', data.content);
      await updateJob(db, jobId, {
        stages_completed: stagesCompleted,
        tokens_used: totalTokens,
      });
    }

    // Stages 4+5: Video Map + Concepts (parallel)
    const needsVideoMap = !data.videoMap;
    const needsConcepts = !data.concepts;

    if (needsVideoMap || needsConcepts) {
      log.info(`[${jobId}] Stages 4-5/${PIPELINE_TOTAL_STAGES}: [videoMap=${needsVideoMap}, concepts=${needsConcepts}]`);

      const [videoMapResult, conceptsResult] = await Promise.all([
        needsVideoMap
          ? (async () => {
              await updateJob(db, jobId, { current_stage: 'video_map' });
              return { output: mapVideoSegments(data.content!, data.resolve!), tokensUsed: 0 };
            })()
          : null,
        needsConcepts
          ? (async () => {
              await updateJob(db, jobId, { current_stage: 'concepts' });
              return linkConceptsStage({
                contentOutput: data.content!,
                videoTitle: config.title || data.resolve!.title,
                userId: config.userId,
                language: config.targetLanguage,
                data: db,
              });
            })()
          : null,
      ]);

      if (videoMapResult) {
        data.videoMap = videoMapResult.output;
        stagesCompleted++;
        await saveOutput(db, jobId, 'videoMap', data.videoMap);
      }
      if (conceptsResult) {
        data.concepts = conceptsResult.output;
        totalTokens += conceptsResult.tokensUsed;
        stagesCompleted++;
        await saveOutput(db, jobId, 'concepts', data.concepts);
      }

      await updateJob(db, jobId, {
        stages_completed: stagesCompleted,
        tokens_used: totalTokens,
      });
    }

    // Stage 6: Write to DB (without quizzes)
    if (!data.write) {
      await updateJob(db, jobId, { current_stage: 'write_db' });
      log.info(`[${jobId}] Stage 6/${PIPELINE_TOTAL_STAGES}: Writing to database...`);

      data.write = await writeToDb({
        data: db,
        resolve: data.resolve!,
        content: data.content!,
        videoMap: data.videoMap!,
        concepts: data.concepts!,
        userId: config.userId,
        title: config.title,
        resourceIdOverride: config.targetResourceId,
      });
      stagesCompleted++;

      await updateJob(db, jobId, {
        status: 'completed',
        stages_completed: stagesCompleted,
        current_stage: null,
        resource_id: data.write.resourceId,
        tokens_used: totalTokens,
      });
    }

    // Log token usage (fire-and-forget)
    logTokenUsage({
      userId: config.userId,
      category: 'pipeline',
      tokens: totalTokens,
    }).catch(() => {});

    log.info(
      `[${jobId}] Pipeline completed! Resource: ${data.write!.resourceId}, Tokens: ${totalTokens}`,
    );

    // Fire-and-forget: generate quizzes in background
    // Resume: if quizzes are already among the saved outputs, skip
    const hasQuizzes = !!(savedOutputs.quizzes);
    if (!hasQuizzes) {
      generateAndWriteQuizzes(
        db,
        jobId,
        data.content!,
        data.write!.resourceId,
        config.targetLanguage,
        config.userId,
        config.deepseekApiKey,
      ).catch((err) => {
        log.error(`[${jobId}] Background quiz generation crashed: ${(err as Error).message}`);
      });
    }
  } catch (error) {
    const errMsg = (error as Error).message;
    log.error(`[${jobId}] Pipeline failed at stage: ${errMsg}`);

    await updateJob(db, jobId, {
      status: 'failed',
      error: errMsg.slice(0, 1000),
      failed_stage: STAGE_ORDER[stagesCompleted] || 'unknown',
      tokens_used: totalTokens,
    });
  }
}
