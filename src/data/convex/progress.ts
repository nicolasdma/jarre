/**
 * The "progress" adapter: implements the port by calling the functions of
 * convex/progress.ts. Owned by front D (plan 5.3), which fills it.
 */

import type { ProgressPort } from '../ports/progress';
import type { AdapterContext } from './client';

export function progressAdapter(ctx: AdapterContext): ProgressPort {
  void ctx;
  return {};
}
