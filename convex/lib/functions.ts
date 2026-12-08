/**
 * The five wrappers every public function of convex/ is built with (plan 3.4).
 * There is no public function without one: tests/convex/guards.test.ts walks
 * the modules and fails on a bare `query`, `mutation` or `action`.
 *
 *   userQuery, userMutation
 *     A signed-in user whose id is on the allow-list. Injects `ctx.user`.
 *   serviceQuery, serviceMutation, serviceAction
 *     The Next server and the scripts, which present JARRE_SERVICE_KEY as the
 *     `service_key` argument. Injects nothing: a function that acts for a user
 *     takes `user_id` as an argument. Next verifies whatever proves the caller
 *     (a session, a voice write token, a webhook signature) before calling.
 *
 * Shared file: closed in phase 0 (plan 5.1).
 */

import { getAuthUserId } from '@convex-dev/auth/server';
import { customAction, customCtx, customMutation, customQuery } from 'convex-helpers/server/customFunctions';
import { v } from 'convex/values';
import { action, env, mutation, query, type QueryCtx } from '../_generated/server';
import { isAllowedUserId, type SessionUser } from './access';
import { fail } from './errors';

export type WrapperName = 'userQuery' | 'userMutation' | 'serviceQuery' | 'serviceMutation' | 'serviceAction';

/** The mark a wrapper leaves on the function it builds; the guard test reads it. */
export const WRAPPER_MARK = '__jarreWrapper';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a function builder of any signature
function marked<B extends (definition: any) => object>(name: WrapperName, builder: B): B {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- same builder, same signature
  return ((definition: any) => Object.assign(builder(definition), { [WRAPPER_MARK]: name })) as B;
}

/**
 * Who the session belongs to, without the allow-list check: null with no
 * session. The session row is read on every call, so a signed-out or revoked
 * session stops working at once, whatever its token says.
 */
export async function sessionProfile(ctx: QueryCtx) {
  const profileId = await getAuthUserId<'user_profiles'>(ctx);
  if (profileId === null) return null;
  return await ctx.db.get(profileId);
}

/** The signed-in, allow-listed user, or the error the caller turns into 401 or 403. */
export async function requireUser(ctx: QueryCtx): Promise<SessionUser> {
  const profile = await sessionProfile(ctx);
  if (!profile) fail('unauthenticated');
  if (!isAllowedUserId(profile.id, env.ALLOWED_USER_IDS)) fail('forbidden');
  return { id: profile.id, email: profile.email };
}

/** Compare two secrets without stopping at the first different character. */
export function sameSecret(given: string, expected: string): boolean {
  let diff = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) {
    diff |= (given.charCodeAt(i % Math.max(given.length, 1)) || 0) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function assertServiceKey(given: string): void {
  const expected = env.JARRE_SERVICE_KEY;
  // A deployment with a missing or trivially short key refuses every service call.
  if (!expected || expected.length < 32 || !sameSecret(given, expected)) fail('forbidden');
}

const serviceInput = {
  args: { service_key: v.string() },
  input: async (_ctx: unknown, { service_key }: { service_key: string }) => {
    assertServiceKey(service_key);
    return { ctx: {}, args: {} };
  },
};

export const userQuery = marked(
  'userQuery',
  customQuery(query, customCtx(async (ctx) => ({ user: await requireUser(ctx) }))),
);

export const userMutation = marked(
  'userMutation',
  customMutation(mutation, customCtx(async (ctx) => ({ user: await requireUser(ctx) }))),
);

export const serviceQuery = marked('serviceQuery', customQuery(query, serviceInput));

export const serviceMutation = marked('serviceMutation', customMutation(mutation, serviceInput));

export const serviceAction = marked('serviceAction', customAction(action, serviceInput));
