/**
 * The "content" port: what lessons, the feed, the interview and practice
 * routes and the curriculum template read (plan 5.3, front A). Every method
 * is one read of one function of convex/content.ts. Rows are picks of
 * `Row<'table'>`; nothing here names the backend.
 *
 * A method that names a resource the caller may not read (someone else's, or
 * none) answers null, as row level security did.
 */

import type { Row } from '../types';

export type LessonSection = Pick<
  Row<'resource_sections'>,
  'id' | 'resource_id' | 'concept_id' | 'section_title' | 'content_markdown' | 'sort_order'
>;

export type ConceptDefinition = Pick<Row<'concepts'>, 'id' | 'name' | 'canonical_definition'>;

/** A `resource_concepts` link with its concept, null if the concept is gone. */
export interface LessonConceptLink {
  concept_id: string;
  is_prerequisite: boolean;
  concepts: ConceptDefinition | null;
}

export type LessonQuiz = Pick<
  Row<'inline_quizzes'>,
  | 'id'
  | 'section_id'
  | 'position_after_heading'
  | 'sort_order'
  | 'format'
  | 'question_text'
  | 'options'
  | 'correct_answer'
  | 'explanation'
  | 'justification_hint'
>;

export type LessonVideoSegment = Pick<
  Row<'video_segments'>,
  | 'id'
  | 'section_id'
  | 'position_after_heading'
  | 'sort_order'
  | 'youtube_video_id'
  | 'start_seconds'
  | 'end_seconds'
  | 'label'
>;

/** A drill as stored, with the URL of its audio (null without one). */
export type LessonDrill = Pick<
  Row<'lesson_drills'>,
  'slug' | 'title' | 'priority' | 'text_en' | 'text_es' | 'audio_path' | 'concept_id' | 'segments'
> & { audio_url: string | null };

/** A lesson's shared content, the same for every learner who may read it. */
export interface Lesson {
  /** Bumped by every content write of this lesson (plan 3.6.5). */
  version: number;
  /** `activate`: the lesson's summary and section blurbs (lesson-overview.ts). Absent from a backend older than this field. */
  resource: Pick<Row<'resources'>, 'title' | 'type' | 'url'> & { interview: unknown; activate?: unknown };
  sections: LessonSection[];
  concepts: LessonConceptLink[];
  /** Active ones only, by sort_order. */
  quizzes: LessonQuiz[];
  videoSegments: LessonVideoSegment[];
  /** By priority, then slug. */
  drillRows: LessonDrill[];
}

export type RecallCard = Pick<Row<'concept_cards'>, 'id' | 'concept_id' | 'front_content' | 'back_content'>;

/** What the feed of a lesson is built from. */
export interface LessonFeed {
  interview: unknown;
  /** The concepts the lesson teaches (not its prerequisites). */
  taught: ConceptDefinition[];
  sections: LessonSection[];
  quizzes: LessonQuiz[];
  drillRows: LessonDrill[];
  /** Active recall cards of the taught concepts. */
  cards: RecallCard[];
}

/** The rows the core curriculum template of a track is built from. */
export interface CoreCurriculum {
  phases: Omit<Row<'curriculum_phase_metadata'>, 'created_at' | 'updated_at' | 'track'>[];
  concepts: Pick<Row<'concepts'>, 'id' | 'name' | 'phase' | 'canonical_definition'>[];
  prerequisites: Row<'concept_prerequisites'>[];
  /** Base, not archived, `curriculum_source` core; by phase, then sort_order. */
  resources: Pick<Row<'resources'>, 'id' | 'title' | 'phase' | 'type' | 'url' | 'estimated_hours' | 'sort_order'>[];
  resourceConcepts: Row<'resource_concepts'>[];
}

export type CatalogResource = Pick<
  Row<'resources'>,
  'id' | 'title' | 'phase' | 'type' | 'url' | 'description' | 'sort_order'
>;

export type StudyPhase = Row<'resources'>['phase'];

/** What an interview route reads from its lesson. Drills and sections are empty unless asked for. */
export interface InterviewLesson {
  interview: unknown;
  drills: Pick<Row<'lesson_drills'>, 'slug' | 'title' | 'text_en'>[];
  sections: Pick<Row<'resource_sections'>, 'section_title' | 'content_markdown' | 'concept_id'>[];
}

export interface RecallDrill {
  interview: unknown;
  drill: Pick<Row<'lesson_drills'>, 'title' | 'text_en'>;
}

export interface ContentPort {
  /** A lesson's shared content in one read. */
  lesson(resource_id: string): Promise<Lesson | null>;
  /** The lesson's content version: one document read. */
  lessonVersion(resource_id: string): Promise<number | null>;
  /** What the lesson's feed is built from, in one read. */
  feed(resource_id: string): Promise<LessonFeed | null>;
  /** Which of these resources have practice drills. */
  resourcesWithDrills(resource_ids: string[]): Promise<string[]>;
  /** Name and canonical definition of each concept that exists among these ids. */
  conceptDefinitions(concept_ids: string[]): Promise<ConceptDefinition[]>;
  /** The core curriculum of a track, for the signed-in user. */
  coreCurriculum(track: string): Promise<CoreCurriculum>;
  /** The same for a script: no user, the service key. */
  coreCurriculumForService(track: string): Promise<CoreCurriculum>;
  /** Base, not archived resources of these phases (every track), by phase then sort_order, at most 60. */
  copilotCatalog(phases: StudyPhase[]): Promise<CatalogResource[]>;
  /** The lesson's interview block, with its drills and sections when asked for. */
  interviewLesson(resource_id: string, include: { drills?: boolean; sections?: boolean }): Promise<InterviewLesson | null>;
  /** One drill of a lesson and the lesson's interview block. */
  recallDrill(resource_id: string, slug: string): Promise<RecallDrill | null>;
}
