/**
 * The "translations" adapter: each method of the port is one call to a
 * service function of convex/translations.ts (plan 5.3, front A).
 */

import { api } from '../../../convex/_generated/api';
import type { TranslationSpend, TranslationsPort } from '../ports/translations';
import type { AdapterContext } from './client';

/** The spend as an argument, left out when there is none (a Convex argument is never `undefined`). */
function withSpent<T extends object>(translation: T, spent: TranslationSpend | undefined): T & { spent?: TranslationSpend } {
  return spent ? { ...translation, spent } : translation;
}

export function translationsAdapter({ service }: AdapterContext): TranslationsPort {
  return {
    getSections: (resource_id, language) => service.query(api.translations.getSections, { resource_id, language }),
    putSection: async (translation, spent) => {
      await service.mutation(api.translations.putSection, withSpent(translation, spent));
    },
    getResource: (resource_id, language) => service.query(api.translations.getResource, { resource_id, language }),
    putResource: async (translation, spent) => {
      await service.mutation(api.translations.putResource, withSpent(translation, spent));
    },
    getQuizzes: async (quiz_ids, language) =>
      quiz_ids.length === 0 ? [] : service.query(api.translations.getQuizzes, { quiz_ids, language }),
    putQuiz: async (translation, spent) => {
      await service.mutation(api.translations.putQuiz, withSpent(translation, spent));
    },
  };
}
