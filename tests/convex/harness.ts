/// <reference types="vite/client" />
/**
 * The harness every Convex test starts from (plan 5.2.8, 6.1): the schema, all
 * the modules of convex/, the login components, and the callers a function has
 * to be tried with:
 *
 *   owner     signed in and on the allow-list
 *   guest     signed in and on the allow-list (another user: "someone else's row")
 *   outsider  signed in, not on the allow-list
 *   anonymous no session
 *   service   the argument a service function needs (`...service`), and
 *             `wrongService` for the refusal
 *
 * Nothing here touches a backend or the network.
 */

import authTest from '@convex-dev/auth/test';
import { registerGoogleOauth } from '../../node_modules/@convex-dev/auth/src/testing/google';
import { convexTest, type TestConvex as ConvexTestOf } from 'convex-test';
import { vi } from 'vitest';
import { components } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import schema from '../../convex/schema';
import { insertRow } from '../../convex/lib/rows';

export const modules = import.meta.glob('../../convex/**/*.ts');

export const SERVICE_KEY = 'test-service-key-0123456789abcdef0123456789abcdef';
export const service = { service_key: SERVICE_KEY } as const;
export const wrongService = { service_key: 'not-the-key-0123456789abcdef0123456789abcdef' } as const;

export const OWNER = { id: '11111111-1111-4111-8111-111111111111', email: 'owner@example.com' } as const;
export const GUEST = { id: '22222222-2222-4222-8222-222222222222', email: 'guest@example.com' } as const;
export const OUTSIDER = { id: '99999999-9999-4999-8999-999999999999', email: 'outsider@example.com' } as const;

const SESSION_TTL = {
  accessTokenTtlSeconds: 3600,
  refreshInactivityTimeoutSeconds: 30 * 24 * 3600,
  sessionMaxLifetimeSeconds: 30 * 24 * 3600,
};

export type TestConvex = ConvexTestOf<typeof schema>;

/** A convex-test instance with the schema, the modules and the login components, and nothing stored. */
export function bareConvex(): TestConvex {
  vi.stubEnv('JARRE_SERVICE_KEY', SERVICE_KEY);
  vi.stubEnv('ALLOWED_USER_IDS', `${OWNER.id},${GUEST.id}`);
  vi.stubEnv('JARRE_ALLOW_SIGNUP', '');
  // Open mode is the default of the app, but nothing opens until a test configures the secret and the owner.
  vi.stubEnv('JARRE_AUTH_MODE', '');
  vi.stubEnv('JARRE_OPEN_SIGNIN_SECRET', '');
  vi.stubEnv('JARRE_OWNER_ID', '');
  vi.stubEnv('CONVEX_CLOUD_URL', 'https://test.convex.cloud');
  // A cloud URL: convex/auth.ts refuses to load there without SITE_URL.
  vi.stubEnv('SITE_URL', 'http://localhost:3000');
  const t = convexTest(schema, modules);
  authTest.registerCore(t);
  registerGoogleOauth(t);
  return t;
}

/** Store a profile and return its Convex id. */
export async function seedProfile(t: TestConvex, user: { id: string; email: string }): Promise<Id<'user_profiles'>> {
  return await t.run(async (ctx) => (await insertRow(ctx, 'user_profiles', { id: user.id, email: user.email }))._id);
}

/** Open a session for a stored profile, the way a finished Google sign-in does, and call as it. */
export async function openSession(t: TestConvex, profileId: Id<'user_profiles'>) {
  const tokens = await t.run(async (ctx) =>
    ctx.runMutation(components.auth.public._internal_dangerous_signIn, {
      claims: { method: 'google', profile: {} },
      componentPath: 'authGoogle',
      userId: profileId,
      ...SESSION_TTL,
    }),
  );
  return { tokens, as: t.withIdentity(authTest.sessionIdentity(tokens)) };
}

/** A caller signed in as a stored profile. */
export async function signedIn(t: TestConvex, profileId: Id<'user_profiles'>) {
  return (await openSession(t, profileId)).as;
}

/** The full harness: three stored profiles and a caller for each case of plan 6.1. */
export async function harness() {
  const t = bareConvex();
  const [ownerId, guestId, outsiderId] = [
    await seedProfile(t, OWNER),
    await seedProfile(t, GUEST),
    await seedProfile(t, OUTSIDER),
  ];
  return {
    t,
    anonymous: t,
    owner: await signedIn(t, ownerId),
    guest: await signedIn(t, guestId),
    outsider: await signedIn(t, outsiderId),
    profileIds: { owner: ownerId, guest: guestId, outsider: outsiderId },
  };
}

/** The code of the ConvexError a call failed with, for `expect(...).rejects`. */
export async function errorCode(call: Promise<unknown>): Promise<string> {
  try {
    await call;
  } catch (error) {
    const data = (error as { data?: unknown }).data;
    const parsed = typeof data === 'string' ? JSON.parse(data) : data;
    return (parsed as { code?: string } | undefined)?.code ?? `threw: ${(error as Error).message}`;
  }
  return 'did not throw';
}
