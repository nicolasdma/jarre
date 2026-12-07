/**
 * Login: Convex Auth v2, Google only (plan 2.3).
 *
 * This is the one module whose public functions are not built with the
 * wrappers of lib/functions.ts: they are the session itself (the guard test
 * lists it as the exception).
 */

import { setupGoogle } from '@convex-dev/auth/methods/google/server';
import { setupConvexAuth } from '@convex-dev/auth/server';
import { v } from 'convex/values';
import { components, internal } from './_generated/api';
import { env, query } from './_generated/server';
import { isAllowedUserId } from './lib/access';
import { sessionProfile } from './lib/functions';

const SITE_URL = env.SITE_URL ?? 'http://localhost:3000';

const auth = setupConvexAuth({
  component: components.auth,
  usersTable: 'user_profiles',
  // The longest Convex signs. A route reads, calls a model for up to a few
  // minutes and then writes with the same token, so a short token would fail
  // those writes; src/proxy.ts renews it well before it ends. It is not what
  // keeps a session alive: every function reads the session row
  // (lib/functions.ts), so signing out takes effect at once.
  accessTokenTtlSeconds: 60 * 60,
});

export const { signOut, refreshSession, isAuthenticated } = auth;

export const { startSignInWithGoogle, completeSignInWithGoogle } = setupGoogle(auth, {
  component: components.authGoogle,
  allowedRedirectOrigins: [SITE_URL],
}).attachUserCallbacks({
  createUser: internal.users.createUser,
  onSignIn: internal.users.onSignIn,
});

/**
 * Who is signed in, for the Next server (src/auth/convex.ts): null with no
 * session. `allowed` says whether the account is on the allow-list, so the
 * proxy and withAuth can tell "sign in" (401) from "no access" (403).
 */
export const sessionUser = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({ id: v.string(), email: v.union(v.string(), v.null()), allowed: v.boolean() }),
  ),
  handler: async (ctx) => {
    const profile = await sessionProfile(ctx);
    if (!profile) return null;
    return {
      id: profile.id,
      email: profile.email,
      allowed: isAllowedUserId(profile.id, env.ALLOWED_USER_IDS),
    };
  },
});
