/**
 * The "evaluations" adapter: implements the port with convex/evaluations.ts.
 * Front D (plan 5.3).
 */

import { api } from '../../../convex/_generated/api';
import type { EvaluationsPort } from '../ports/evaluations';
import type { AdapterContext } from './client';

export function evaluationsAdapter({ user }: AdapterContext): EvaluationsPort {
  return {
    get: (evaluation_id) => user.query(api.evaluations.get, { evaluation_id }),
    history: (options) => user.query(api.evaluations.history, options),
    saveContext: (resource_id, concept_ids) => user.query(api.evaluations.saveContext, { resource_id, concept_ids }),
    save: (evaluation) => user.mutation(api.evaluations.save, evaluation),
    record: (evaluation) => user.mutation(api.evaluations.record, evaluation),
  };
}
