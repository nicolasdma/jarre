/**
 * The "pipeline" adapter: implements the port by calling the functions of
 * convex/pipeline.ts. Owned by front F (plan 5.3).
 *
 * `writeCourse` cuts a course into mutations that stay well under Convex's
 * transaction limits (16 MiB written, 16,000 documents): sections by bytes,
 * quizzes and video segments by count.
 */

import { api } from '../../../convex/_generated/api';
import {
  STAGE_OUTPUT_NAMES,
  type CourseWrite,
  type CourseWritten,
  type PipelinePort,
  type StageOutputName,
} from '../ports/pipeline';
import type { AdapterContext } from './client';

/** At most this many rows per batch of quizzes or segments (the old insert batch). */
export const ROW_BATCH = 200;
/** At most this much section text per batch. */
export const SECTION_BATCH_BYTES = 4 * 1024 * 1024;
const SECTION_BATCH_MAX = 50;

function sectionBytes(section: CourseWrite['sections'][number]): number {
  return (section.content_markdown.length + (section.content_original?.length ?? 0)) * 2 + 1024;
}

/** Cut sections into batches by size, keeping their order. */
export function sectionBatches<T extends CourseWrite['sections'][number]>(sections: T[]): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let bytes = 0;
  for (const section of sections) {
    const size = sectionBytes(section);
    if (current.length > 0 && (bytes + size > SECTION_BATCH_BYTES || current.length >= SECTION_BATCH_MAX)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(section);
    bytes += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

function chunks<T>(rows: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

export function pipelineAdapter({ user, service }: AdapterContext): PipelinePort {
  const stageOutputs = async (jobId: string, stages: readonly StageOutputName[]) => {
    const files = await service.action(api.pipeline.stageOutputs, { job_id: jobId, stages: [...stages] });
    const out: Partial<Record<StageOutputName, unknown>> = {};
    for (const { stage, json } of files) out[stage as StageOutputName] = JSON.parse(json);
    return out;
  };

  return {
    job: (id) => user.query(api.pipeline.job, { id }),
    regenerationTarget: (resource_id) => user.query(api.pipeline.regenerationTarget, { resource_id }),
    courseState: (resource_id) => user.query(api.pipeline.courseState, { resource_id }),

    jobOf: (id) => service.query(api.pipeline.jobOf, { id }),
    createJob: async (input) => {
      await service.mutation(api.pipeline.createJob, input);
    },
    updateJob: async (id, patch) => {
      await service.mutation(api.pipeline.updateJob, { id, patch });
    },
    completedJobsForVideo: (video_id, { excludeJobId, limit }) =>
      service.query(api.pipeline.completedJobsForVideo, { video_id, exclude_job_id: excludeJobId, limit }),
    saveStageOutput: async (job_id, stage, value) => {
      await service.action(api.pipeline.saveStageOutput, { job_id, stage, json: JSON.stringify(value) });
    },
    stageOutput: async (jobId, stage) => (await stageOutputs(jobId, [stage]))[stage] ?? null,
    stageOutputs: (jobId) => stageOutputs(jobId, STAGE_OUTPUT_NAMES),
    curriculumConcepts: (phases) => service.query(api.pipeline.curriculumConcepts, phases ? { phases } : {}),
    targetPhase: (concept_ids, user_id) => service.query(api.pipeline.targetPhase, { concept_ids, user_id }),
    ensureConcepts: (phase, concepts, createdBy) =>
      service.mutation(api.pipeline.ensureConcepts, { phase, concepts, created_by: createdBy }),

    writeCourse: async (course): Promise<CourseWritten> => {
      const resource_id = course.resourceId;
      const { phase } = await service.mutation(api.pipeline.courseBegin, {
        resource_id,
        require_existing: course.requireExisting,
        user_id: course.userId,
        title: course.title,
        source_url: course.sourceUrl,
        new_type: course.newType,
        activate_data: course.activateData,
        linked_concept_ids: course.linkedConceptIds,
        resource_concepts: course.resourceConcepts,
      });

      const sectionIdByTitle = new Map<string, string>();
      const numbered = course.sections.map((section, i) => ({ ...section, sort_order: i + 1 }));
      for (const batch of sectionBatches(numbered)) {
        const written = await service.mutation(api.pipeline.courseSections, {
          resource_id,
          phase,
          source_title: course.sourceTitle,
          sections: batch,
        });
        for (const { title, id } of written) sectionIdByTitle.set(title, id);
      }

      const unmatched = new Set<string>();
      const withSection = <R>(groups: { sectionTitle: string; rows: R[] }[]) => {
        const rows: (R & { section_id: string })[] = [];
        for (const group of groups) {
          const section_id = sectionIdByTitle.get(group.sectionTitle);
          if (!section_id) {
            unmatched.add(group.sectionTitle);
            continue;
          }
          for (const row of group.rows) rows.push({ ...row, section_id });
        }
        return rows;
      };

      let quizzesCreated = 0;
      for (const rows of chunks(withSection(course.quizzes), ROW_BATCH)) {
        quizzesCreated += await service.mutation(api.pipeline.courseQuizzes, { resource_id, rows });
      }
      let videoSegmentsCreated = 0;
      for (const rows of chunks(withSection(course.videoSegments), ROW_BATCH)) {
        videoSegmentsCreated += await service.mutation(api.pipeline.courseVideoSegments, { resource_id, rows });
      }

      return {
        phase,
        sectionsCreated: course.sections.length,
        quizzesCreated,
        videoSegmentsCreated,
        unmatchedSectionTitles: [...unmatched],
      };
    },

    courseSectionIds: (resource_id) => service.query(api.pipeline.courseSectionIds, { resource_id }),
    insertQuizzes: async (resource_id, rows) => {
      let inserted = 0;
      for (const batch of chunks(rows, ROW_BATCH)) {
        inserted += await service.mutation(api.pipeline.courseQuizzes, { resource_id, rows: batch });
      }
      return inserted;
    },
    scriptSource: (resource_id) => service.query(api.pipeline.scriptSource, { resource_id }),
    upsertTargetResource: async (input) => {
      await service.mutation(api.pipeline.upsertTargetResource, input);
    },
  };
}
