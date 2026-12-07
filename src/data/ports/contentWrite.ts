/**
 * The "contentWrite" port: loading lessons and card packs into the content
 * tables (plan 5.3, front B). Every method is the service's: the scripts call
 * it through `dataForService()`.
 *
 * The rows are built by the caller (scripts/seed-lesson.ts, with the stable
 * ids of src/lib/lessons/lesson-format.ts); this port stores them, in as many
 * calls as the backend's limits ask for.
 */

import type { Row } from '../types';

export type LessonConceptInput = Pick<Row<'concepts'>, 'id' | 'name' | 'slug' | 'canonical_definition' | 'phase' | 'track'>;

export type LessonResourceInput = Pick<
  Row<'resources'>,
  'id' | 'title' | 'type' | 'phase' | 'track' | 'description' | 'language' | 'estimated_hours' | 'sort_order'
>;

export type LessonSectionInput = Pick<
  Row<'resource_sections'>,
  'id' | 'concept_id' | 'section_title' | 'sort_order' | 'content_markdown'
>;

export type LessonQuizInput = Pick<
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

export type LessonQuestionInput = Pick<
  Row<'question_bank'>,
  'id' | 'concept_id' | 'type' | 'format' | 'question_text' | 'expected_answer' | 'difficulty' | 'resource_section_id'
>;

export type LessonCardInput = Pick<
  Row<'concept_cards'>,
  'id' | 'concept_id' | 'card_type' | 'front_content' | 'back_content' | 'difficulty'
>;

export type LessonDrillInput = Pick<
  Row<'lesson_drills'>,
  'slug' | 'priority' | 'title' | 'text_en' | 'text_es' | 'audio_path' | 'concept_id' | 'segments'
>;

/** Everything a lesson file puts in the content tables. */
export interface LessonWrite {
  resource: LessonResourceInput;
  activate_data: unknown;
  /** Left out (undefined): the stored interview stays as it is. */
  interview?: unknown;
  concepts: LessonConceptInput[];
  sections: LessonSectionInput[];
  quizzes: LessonQuizInput[];
  questions: LessonQuestionInput[];
  cards: LessonCardInput[];
  drills: LessonDrillInput[];
}

/** Where a lesson stands in its phase: its own sort order, and the first one of the core lessons there. */
export interface LessonPlacement {
  sort_order: number | null;
  phase_first: number | null;
}

export type OwnerCandidate = Pick<Row<'user_profiles'>, 'id' | 'display_name' | 'last_active_at' | 'total_evaluations'>;

/** A card as the duplicate check reads it (`cardContentKey`). */
export type EnrolledCard = Pick<Row<'concept_cards'>, 'id' | 'card_type' | 'front_content' | 'back_content'>;

/** A lesson as stored, for the scripts that read one back. */
export interface StoredLesson {
  resource: Row<'resources'> & { interview: unknown; activate_data: unknown };
  /** In `sort_order`. */
  sections: Row<'resource_sections'>[];
  /** In `priority`, then slug. */
  drills: Row<'lesson_drills'>[];
}

/** A curated card (the packs of scripts/seed-concept-cards.ts): the id is new on every insert. */
export type CuratedCardInput = Pick<
  Row<'concept_cards'>,
  'concept_id' | 'card_type' | 'front_content' | 'back_content' | 'difficulty'
> & { related_concept_id?: string | null };

export interface ContentWritePort {
  /** Profiles, most recently active first: who the seed enrolls when no user is named. */
  ownerCandidates(limit: number): Promise<OwnerCandidate[]>;
  placement(resource_id: string, track: string, phase: Row<'resources'>['phase']): Promise<LessonPlacement>;
  /**
   * Insert or update every row of the lesson, by its id (drills by slug).
   * Several calls; each that changes what a reader sees bumps the lesson's version.
   */
  upsertLesson(lesson: LessonWrite): Promise<void>;
  /** Deactivate the active quizzes of these sections, or questions or cards of these concepts, not in `keep`. */
  deactivateMissing(
    resource_id: string,
    kind: 'quizzes' | 'questions' | 'cards',
    scope: string[],
    keep: string[],
  ): Promise<number>;
  /** Delete the lesson's sections (by id, with their quizzes, segments and translations) or drills (by slug) not in `keep`. */
  deleteMissing(resource_id: string, kind: 'sections' | 'drills', keep: string[]): Promise<number>;
  /** The ids of every card the user has in review, and the content of those still stored. */
  enrolledCards(user_id: string): Promise<{ ids: Set<string>; cards: EnrolledCard[] }>;
  /** Raise these concepts to level 1 (never lower) and enroll these cards, for this user. */
  enrollOwner(
    user_id: string,
    resource_id: string,
    concept_ids: string[],
    card_ids: string[],
  ): Promise<{ raised: number; enrolled: number }>;
  /** A lesson as stored, or null. */
  lesson(resource_id: string): Promise<StoredLesson | null>;
  /** Which of these concepts exist. */
  existingConcepts(ids: string[]): Promise<Set<string>>;
  /** Which of these concepts already have a card. */
  conceptsWithCards(concept_ids: string[]): Promise<Set<string>>;
  /** Insert curated cards. Returns how many. */
  insertCards(cards: CuratedCardInput[]): Promise<number>;
}
