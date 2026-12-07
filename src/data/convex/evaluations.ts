/**
 * The "evaluations" adapter: implements the port by calling the functions of
 * convex/evaluations.ts. Owned by front D (plan 5.3), which fills it.
 */

import type { EvaluationsPort } from '../ports/evaluations';
import type { AdapterContext } from './client';

export function evaluationsAdapter(ctx: AdapterContext): EvaluationsPort {
  void ctx;
  return {};
}
