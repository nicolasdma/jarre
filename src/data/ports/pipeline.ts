/**
 * The "pipeline" port: the state of a source-to-course job and the writes
 * that turn its outputs into a lesson. Owned by front F (plan 5.3).
 *
 * The orchestrator runs for minutes after the request that started it (and
 * from scripts with no user at all), so everything it calls is a server
 * method that names the user; only `job`, `regenerationTarget` and
 * `courseState` run as the signed-in user, for the routes.
 */

import type { Row } from '../types';

export type PipelineJob = Row<'pipeline_jobs'>;
export type Resource = Row<'resources'>;
export type Phase = Row<'concepts'>['phase'];

/** The stages whose output is kept for resuming a job. */
export type StageOutputName = 'resolve' | 'segment' | 'content' | 'videoMap' | 'concepts' | 'quizzes';
export const STAGE_OUTPUT_NAMES: readonly StageOutputName[] = ['resolve', 'segment', 'content', 'videoMap', 'concepts', 'quizzes'];

export type JobPatch = Partial<
  Pick<
    PipelineJob,
    | 'status'
    | 'current_stage'
    | 'stages_completed'
    | 'video_id'
    | 'title'
    | 'language'
    | 'resource_id'
    | 'error'
    | 'failed_stage'
    | 'tokens_used'
  >
> & { stages_completed?: number; tokens_used?: number };

export interface CurriculumConcept {
  id: string;
  name: string;
  canonical_definition: string;
}

export interface QuizRowInput {
  position_after_heading: string;
  sort_order: number;
  format: 'mc' | 'tf' | 'mc2';
  question_text: string;
  options: { label: string; text: string }[] | null;
  correct_answer: string;
  explanation: string;
  justification_hint: string | null;
}

export interface VideoSegmentRowInput {
  position_after_heading: string;
  sort_order: number;
  youtube_video_id: string;
  start_seconds: number;
  end_seconds: number;
  label: string | null;
}

/** A course as write-to-db.ts hands it over. Quizzes and segments name their section by title. */
export interface CourseWrite {
  resourceId: string;
  /** Regenerating a curriculum resource: it must exist, and keeps its phase and order. */
  requireExisting: boolean;
  userId: string;
  title: string;
  /** The title of the source, for the definition of a concept a section has to create. */
  sourceTitle: string;
  sourceUrl: string | null;
  /** The type of a resource created now. */
  newType: 'paper' | 'lecture';
  activateData: unknown;
  /** Curriculum concepts the course links to (they decide its phase). */
  linkedConceptIds: string[];
  resourceConcepts: { concept_id: string; is_prerequisite: boolean }[];
  sections: {
    title: string;
    concept_name: string;
    concept_slug: string;
    candidate_concept_id: string | null;
    content_markdown: string;
    content_original: string | null;
    start_page: number | null;
    end_page: number | null;
  }[];
  quizzes: { sectionTitle: string; rows: QuizRowInput[] }[];
  videoSegments: { sectionTitle: string; rows: VideoSegmentRowInput[] }[];
}

export interface CourseWritten {
  phase: Phase;
  sectionsCreated: number;
  quizzesCreated: number;
  videoSegmentsCreated: number;
  /** Section titles that quizzes or segments named and no section had. */
  unmatchedSectionTitles: string[];
}

export interface PipelinePort {
  // ----- the signed-in user (routes)
  /** The user's job; null if it is not theirs. */
  job(id: string): Promise<PipelineJob | null>;
  /** A resource the user may regenerate (base or own); null otherwise. */
  regenerationTarget(resourceId: string): Promise<{ id: string; title: string; url: string | null; created_by: string | null } | null>;
  /** Null if the resource does not exist for the user; else its section count, up to 2. */
  courseState(resourceId: string): Promise<{ sections: number } | null>;

  // ----- the server (orchestrator, scripts)
  jobOf(id: string): Promise<PipelineJob | null>;
  createJob(input: { id: string; user_id: string; url: string; title: string | null; language: string; total_stages: number }): Promise<void>;
  /** `updated_at` becomes now. A job that does not exist is left alone. */
  updateJob(id: string, patch: JobPatch): Promise<void>;
  /** Ids of the newest completed jobs of a video, newest first. */
  completedJobsForVideo(videoId: string, options: { excludeJobId: string; limit: number }): Promise<string[]>;
  /** Keep a stage's output (any JSON value, several MB at most). */
  saveStageOutput(jobId: string, stage: StageOutputName, value: unknown): Promise<void>;
  /** A stage's output, or null if the job has none. */
  stageOutput(jobId: string, stage: StageOutputName): Promise<unknown | null>;
  /** Every stored stage output of a job. */
  stageOutputs(jobId: string): Promise<Partial<Record<StageOutputName, unknown>>>;
  /** The curriculum concepts by name, optionally only those of some phases. */
  curriculumConcepts(phases?: string[]): Promise<CurriculumConcept[]>;
  /** The phase of a course: its linked concepts', else the user's current phase, else '0'. */
  targetPhase(conceptIds: string[], userId: string): Promise<Phase>;
  /** Reuse concepts that exist by id or slug, create the rest in `phase`, owned by `createdBy` (the course's user). */
  ensureConcepts(
    phase: Phase,
    concepts: { id: string; name: string; slug: string; canonical_definition: string }[],
    createdBy: string,
  ): Promise<{ id: string; name: string; slug: string; isNew: boolean }[]>;
  /** Write a course: the resource, its concept links, sections, quizzes and video segments. */
  writeCourse(course: CourseWrite): Promise<CourseWritten>;
  /** The sections of a course, id and title. */
  courseSectionIds(resourceId: string): Promise<{ id: string; section_title: string }[]>;
  /** Insert quizzes of a course's sections. Returns how many were inserted. */
  insertQuizzes(resourceId: string, rows: (QuizRowInput & { section_id: string })[]): Promise<number>;
  /** A resource to copy (scripts/run-pipeline-resource.ts) and the most recently active user. */
  scriptSource(resourceId: string): Promise<{ resource: Resource | null; latest_user_id: string | null }>;
  upsertTargetResource(input: {
    id: string;
    title: string;
    url: string;
    type: Resource['type'];
    phase: Phase;
    sort_order: number;
    estimated_hours: number | null;
    author: string | null;
    description: string | null;
    created_by: string;
    language: string;
  }): Promise<void>;
}
