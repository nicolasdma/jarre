/**
 * The "insights" adapter: implements the port by calling the functions of
 * convex/insights.ts. Owned by front F (plan 5.3), which fills it.
 */

import type { InsightsPort } from '../ports/insights';
import type { AdapterContext } from './client';

export function insightsAdapter(ctx: AdapterContext): InsightsPort {
  void ctx;
  return {};
}
