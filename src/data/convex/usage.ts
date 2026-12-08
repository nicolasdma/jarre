/**
 * The "usage" adapter: implements the port by calling convex/usage.ts. The
 * spend caps and recording tokens run as the server (the caps were read with
 * the admin client, and only the server writes usage); the screens read the
 * signed-in user's own usage.
 */

import { api } from '../../../convex/_generated/api';
import { utcMonth, type UsagePort } from '../ports/usage';
import type { AdapterContext } from './client';

export function usageAdapter({ user, service }: AdapterContext): UsagePort {
  return {
    tokenSpendOf: (user_id, since, month) => service.query(api.usage.tokenSpendOf, { user_id, since, month }),
    voiceSpendOf: (user_id, since, month) => service.query(api.usage.voiceSpendOf, { user_id, since, month }),
    month: (now) => user.query(api.usage.month, { month: utcMonth(now) }),
    tokenHistory: (since) => user.query(api.usage.tokenHistory, { since }),
    recordTokens: async (user_id, category, tokens) => {
      await service.mutation(api.usage.recordTokens, { user_id, category, tokens });
    },
    awardXp: (user_id, amount, source, source_id) =>
      service.mutation(api.usage.awardXp, { user_id, amount, source, source_id }),
  };
}
