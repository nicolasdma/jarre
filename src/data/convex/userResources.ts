/**
 * The "userResources" adapter: implements the port by calling the functions of
 * convex/userResources.ts. Owned by front F (plan 5.3).
 */

import { api } from '../../../convex/_generated/api';
import type { UserResourcesPort } from '../ports/userResources';
import type { AdapterContext } from './client';

export function userResourcesAdapter({ user, service }: AdapterContext): UserResourcesPort {
  return {
    detail: (id, options) => user.query(api.userResources.detail, { id, with_body: options?.withBody ?? false }),
    startIngest: (input) => user.mutation(api.userResources.startIngest, input),
    saveRawContent: async (id, raw_content) => {
      await user.mutation(api.userResources.saveRawContent, { id, raw_content });
    },
    failIngest: async (id) => {
      await user.mutation(api.userResources.failIngest, { id });
    },
    finishIngest: async (id, result) => {
      await user.mutation(api.userResources.finishIngest, { id, ...result });
    },
    remove: (id) => user.mutation(api.userResources.remove, { id }),
    explorationContext: (session_id, user_resource_id) =>
      user.query(api.userResources.explorationContext, { session_id, user_resource_id }),
    saveExploration: async ({ sessionId, userResourceId, summary, connections, log_metadata }) => {
      await user.mutation(api.userResources.saveExploration, {
        session_id: sessionId,
        user_resource_id: userResourceId,
        summary,
        connections,
        log_metadata,
      });
    },
    syncFromCourse: (user_id, resource_id) => service.mutation(api.userResources.syncFromCourse, { user_id, resource_id }),
  };
}
