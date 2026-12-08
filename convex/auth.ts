/**
 * Login: Convex Auth v2 (plan 2.3). How a session opens is one switch,
 * JARRE_AUTH_MODE (src/lib/auth-mode.ts):
 *
 *   open    (default) the Next server signs in as the configured owner with
 *           `signInAsOwner`; nobody sees a login screen.
 *   google  Google only, allow-listed accounts.
 *
 * This is the one module whose public functions are not built with the
 * wrappers of lib/functions.ts: they are the session itself (the guard test
 * lists it as the exception).
 */

import { setupGoogle } from '@convex-dev/auth/methods/google/server';
import { setupConvexAuth } from '@convex-dev/auth/server';
import { v } from 'convex/values';
import { components, internal } from './_generated/api';
import { env, mutation, query } from './_generated/server';
import { parseAuthMode } from '../src/lib/auth-mode';
import { isAllowedUserId } from './lib/access';
import { fail } from './lib/errors';
import { sameSecret, sessionProfile } from './lib/functions';
import { getRow } from './lib/rows';

/** Whether this deployment runs on this machine (the local backend), where the dev origin is the default. */
export function isLocalDeployment(cloudUrl: string | undefined): boolean {
  if (!cloudUrl) return true;
  try {
    const host = new URL(cloudUrl).hostname;
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

/**
 * The origin sign-in may return to. A cloud deployment without SITE_URL
 * refuses to load this module, so the push and every sign-in fail with this
 * message instead of sending people back to localhost. Only a local backend
 * falls back to the dev server.
 */
export function siteUrlFor(siteUrl: string | undefined, cloudUrl: string | undefined): string {
  if (siteUrl) return siteUrl;
  if (isLocalDeployment(cloudUrl)) return 'http://localhost:3000';
  throw new Error('SITE_URL is not set on this deployment: npx convex env set SITE_URL <origin of the app>');
}

const SITE_URL = siteUrlFor(env.SITE_URL, env.CONVEX_CLOUD_URL);

const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60;

/** The lifetimes of every session, however it was opened. */
const SESSION_TTL = {
  // The longest Convex signs. A route reads, calls a model for up to a few
  // minutes and then writes with the same token, so a short token would fail
  // those writes; src/proxy.ts renews it well before it ends. It is not what
  // keeps a session alive: every function reads the session row
  // (lib/functions.ts), so signing out takes effect at once.
  accessTokenTtlSeconds: 60 * 60,
  // The defaults of Convex Auth, written out because `signInAsOwner` passes them itself.
  refreshInactivityTimeoutSeconds: THIRTY_DAYS_SECONDS,
  sessionMaxLifetimeSeconds: THIRTY_DAYS_SECONDS,
};

const auth = setupConvexAuth({
  component: components.auth,
  usersTable: 'user_profiles',
  ...SESSION_TTL,
});

export const { signOut, refreshSession, isAuthenticated } = auth;

export const { startSignInWithGoogle, completeSignInWithGoogle } = setupGoogle(auth, {
  component: components.authGoogle,
  allowedRedirectOrigins: [SITE_URL],
}).attachUserCallbacks({
  createUser: internal.users.createUser,
  onSignIn: internal.users.onSignIn,
});

const vTokenBundle = v.object({
  accessToken: v.string(),
  refreshToken: v.string(),
  refreshTokenExpiresAt: v.number(),
  userId: v.string(),
});

/** The shortest sign-in secret a deployment accepts: 32 random bytes in hex are 64 characters. */
export const OPEN_SIGNIN_SECRET_MIN_LENGTH = 32;

/**
 * Open mode (owner, 2026-12-07): a session of the configured owner, for the
 * Next server alone (src/auth/open-mode.ts). It is public because Next calls
 * it over HTTP like any client, so everything rests on these checks:
 *
 * - the deployment is in open mode: with JARRE_AUTH_MODE=google it refuses,
 *   whatever the secret;
 * - the caller presents JARRE_OPEN_SIGNIN_SECRET, compared in constant time; a
 *   deployment with no secret, or a short one, refuses every call;
 * - it takes no user: the session is for JARRE_OWNER_ID and nobody else, and
 *   that profile must exist and be on the allow-list.
 *
 * The session is like any other: every function still reads it and checks the
 * allow-list (lib/functions.ts), and the owner's budgets and limits apply.
 *
 * Convex Auth has no public API for an app-defined method yet (`bindMethod` is
 * internal in 2.1.0), so this ends where its own methods end: the core's
 * `_internal_dangerous_signIn`, with the user the checks above produced.
 */
export const signInAsOwner = mutation({
  args: { secret: v.string() },
  returns: v.object({ status: v.literal('complete'), tokens: vTokenBundle }),
  handler: async (ctx, { secret }) => {
    if (parseAuthMode(env.JARRE_AUTH_MODE) !== 'open') fail('forbidden', 'not_open');
    const expected = env.JARRE_OPEN_SIGNIN_SECRET;
    if (!expected || expected.length < OPEN_SIGNIN_SECRET_MIN_LENGTH || !sameSecret(secret, expected)) {
      fail('forbidden');
    }
    const ownerId = (env.JARRE_OWNER_ID ?? '').trim().toLowerCase();
    if (!ownerId) fail('forbidden', 'owner_not_configured');
    const owner = await getRow(ctx, 'user_profiles', ownerId);
    if (!owner || !isAllowedUserId(owner.id, env.ALLOWED_USER_IDS)) fail('forbidden', 'owner_not_found');

    const tokens = await ctx.runMutation(components.auth.public._internal_dangerous_signIn, {
      claims: { method: 'owner', profile: {} },
      // The core itself: no sign-in component stands behind this session.
      componentPath: 'auth',
      userId: owner._id,
      ...SESSION_TTL,
    });
    return { status: 'complete' as const, tokens };
  },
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
