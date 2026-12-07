/**
 * Token usage tracking: fire-and-forget logging of the model tokens a request
 * spent, which the spend caps of rate-limit.ts read back. Never throws:
 * failures are logged and don't break the caller.
 *
 * The call shape did not change in the migration: `logTokenUsage({ userId,
 * category, tokens })`. It records as the server (`dataForService()`), since
 * only the server writes usage; a test or a caller that already holds a
 * DataAccess passes it as the second argument.
 */

import { dataForService, type DataAccess } from '@/data';
import { createLogger } from '@/lib/logger';

const log = createLogger('TokenUsage');

export async function logTokenUsage(
  params: { userId: string; category: string; tokens: number },
  data?: Pick<DataAccess, 'usage'>,
): Promise<void> {
  if (params.tokens <= 0) return;
  try {
    await (data ?? dataForService()).usage.recordTokens(params.userId, params.category, params.tokens);
  } catch (err) {
    log.warn(`Failed to log ${params.tokens} tokens (${params.category}):`, (err as Error).message);
  }
}
