/**
 * The "tutorMemory" adapter: implements the port by calling the functions of
 * convex/tutorMemory.ts. Owned by front E (plan 5.3).
 */

import { api } from '../../../convex/_generated/api';
import type { TutorMemoryPort } from '../ports/tutorMemory';
import type { AdapterContext } from './client';

export function tutorMemoryAdapter({ user, service }: AdapterContext): TutorMemoryPort {
  return {
    get: (concept_ids) => user.query(api.tutorMemory.get, { concept_ids }),
    merge: async (entries) => {
      await user.mutation(api.tutorMemory.merge, { entries });
    },
    lessonEvidence: (resource_id) => user.query(api.tutorMemory.lessonEvidence, { resource_id }),
    deleteEvidence: async (id) => {
      await user.mutation(api.tutorMemory.deleteEvidence, { id });
    },
    replaceSessionEvidence: (input) => service.mutation(api.tutorMemory.replaceSessionEvidence, input),
  };
}
