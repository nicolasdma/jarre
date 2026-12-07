/**
 * Moved to src/auth/session.ts (plan 3.2). This file only forwards, so the
 * pages each front owns keep compiling until that front converts them; it is
 * deleted at the cleanup.
 */

export { getProfile, getSession } from '@/auth/session';
