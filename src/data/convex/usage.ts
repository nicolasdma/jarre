/**
 * The "usage" adapter: implements the port by calling the functions of
 * convex/usage.ts. Owned by front H (plan 5.3), which fills it.
 */

import type { UsagePort } from '../ports/usage';
import type { AdapterContext } from './client';

export function usageAdapter(ctx: AdapterContext): UsagePort {
  void ctx;
  return {};
}
