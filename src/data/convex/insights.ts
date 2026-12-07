/**
 * The "insights" adapter: implements the port by calling the functions of
 * convex/insights.ts. Owned by front F (plan 5.3).
 */

import { api } from '../../../convex/_generated/api';
import type { InsightsPort } from '../ports/insights';
import type { AdapterContext } from './client';

export function insightsAdapter({ user }: AdapterContext): InsightsPort {
  return {
    pending: () => user.query(api.insights.pending, {}),
    setStatus: (id, status) => user.mutation(api.insights.setStatus, { id, status }),
    save: (suggestions) => user.mutation(api.insights.save, { suggestions }),
    resourceLinks: (user_resource_id) => user.query(api.insights.resourceLinks, { user_resource_id }),
    gaps: (before) => user.query(api.insights.gaps, { before }),
    advancedConcepts: () => user.query(api.insights.advancedConcepts, {}),
  };
}
