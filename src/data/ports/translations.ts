/**
 * The "translations" port: the cache of on-demand translations of a lesson
 * (src/lib/translation/translate-service.ts), by what they translate and the
 * target language (plan 5.3, front A). The server reads and writes it on its
 * own (service functions); a `put` replaces what there was, bumps the
 * lesson's content version and records what it cost when told.
 */

import type { Row } from '../types';

/** What a translation cost: recorded with it as token usage. */
export interface TranslationSpend {
  user_id: string;
  category: string;
  tokens: number;
}

export interface SectionsWithTranslations {
  sections: Pick<Row<'resource_sections'>, 'id' | 'concept_id' | 'section_title' | 'content_markdown' | 'sort_order'>[];
  translations: Pick<Row<'section_translations'>, 'section_id' | 'section_title' | 'content_markdown' | 'content_hash'>[];
}

export type CachedQuizTranslation = Pick<
  Row<'quiz_translations'>,
  'quiz_id' | 'question_text' | 'options' | 'explanation' | 'justification_hint' | 'content_hash'
>;

export interface QuizTranslationInput {
  quiz_id: string;
  language: string;
  question_text: string;
  options: { label: string; text: string }[] | null;
  explanation: string;
  justification_hint: string | null;
  content_hash: string;
}

export interface TranslationsPort {
  /** A lesson's sections by sort_order and their cached translations into `language`. */
  getSections(resource_id: string, language: string): Promise<SectionsWithTranslations>;
  putSection(
    translation: Pick<Row<'section_translations'>, 'section_id' | 'language' | 'section_title' | 'content_markdown' | 'content_hash'>,
    spent?: TranslationSpend,
  ): Promise<void>;
  /** The cached translation of a resource's activate data, or null. */
  getResource(resource_id: string, language: string): Promise<Pick<Row<'resource_translations'>, 'activate_data' | 'content_hash'> | null>;
  putResource(
    translation: Pick<Row<'resource_translations'>, 'resource_id' | 'language' | 'activate_data' | 'content_hash'>,
    spent?: TranslationSpend,
  ): Promise<void>;
  /** The cached translations of the quizzes among these ids that have one. */
  getQuizzes(quiz_ids: string[], language: string): Promise<CachedQuizTranslation[]>;
  putQuiz(translation: QuizTranslationInput, spent?: TranslationSpend): Promise<void>;
}
