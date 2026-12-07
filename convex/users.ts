/**
 * The callbacks Convex Auth runs when someone signs in with Google.
 *
 * The app's users table is `user_profiles`. A Google account is tied to the
 * profile that has its verified email: the two accounts that existed in
 * Supabase keep their id, so no `user_id` changes anywhere (plan 2.3, 3.3).
 * An email with no profile cannot get in, unless the deployment opens sign-up
 * (JARRE_ALLOW_SIGNUP=1, a self-hosted copy).
 */

import { vGoogleProfile } from '@convex-dev/auth/methods/google/server';
import { v } from 'convex/values';
import { env, internalMutation } from './_generated/server';
import { isAllowedUserId } from './lib/access';
import { fail } from './lib/errors';
import { insertRow, patchRow } from './lib/rows';

const googleMethod = v.object({ name: v.literal('google'), profile: vGoogleProfile });

/** Runs once per Google account, the first time it signs in. */
export const createUser = internalMutation({
  args: { method: googleMethod },
  returns: v.id('user_profiles'),
  handler: async (ctx, { method }) => {
    const { profile } = method;
    // An unverified email proves nothing about who owns the address.
    const email = profile.emailVerified ? profile.email?.trim().toLowerCase() : undefined;
    if (!email) fail('forbidden', 'email_not_verified');

    const existing = await ctx.db
      .query('user_profiles')
      .withIndex('by_email', (q) => q.eq('email', email))
      .unique();
    if (existing) return existing._id;

    if (env.JARRE_ALLOW_SIGNUP !== '1') fail('forbidden', 'not_allowed');
    // What the Postgres trigger handle_new_user created.
    const created = await insertRow(ctx, 'user_profiles', {
      id: crypto.randomUUID(),
      display_name: profile.name ?? 'User',
      email,
    });
    return created._id;
  },
});

/** Runs on every sign-in, the first included: an account off the allow-list gets no session. */
export const onSignIn = internalMutation({
  args: { method: googleMethod, userId: v.id('user_profiles') },
  returns: v.null(),
  handler: async (ctx, { method, userId }) => {
    const profile = await ctx.db.get(userId);
    if (!profile || !isAllowedUserId(profile.id, env.ALLOWED_USER_IDS)) fail('forbidden', 'not_allowed');
    if (profile.display_name === null && method.profile.name) {
      await patchRow(ctx, 'user_profiles', profile, { display_name: method.profile.name });
    }
    return null;
  },
});
