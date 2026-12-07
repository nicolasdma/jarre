/**
 * The "review" adapter: implements the port by calling the functions of
 * convex/review.ts. Owned by front C (plan 5.3), which fills it.
 */

import type { ReviewPort } from '../ports/review';
import type { AdapterContext } from './client';

export function reviewAdapter(ctx: AdapterContext): ReviewPort {
  void ctx;
  return {};
}
