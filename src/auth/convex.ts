/**
 * Login on the server, with Convex Auth (plan 2.3). With ./convex-client.tsx,
 * the only files outside src/data/convex/ and convex/ that import the SDK.
 *
 * The session is two httpOnly cookies the proxy keeps fresh. Who it belongs to
 * is asked to the backend (`auth.sessionUser`), which reads the session row:
 * a signed-out or revoked session is nobody at once.
 */

import { setupConvexAuthServer } from '@convex-dev/auth/ssr';
import { setupConvexAuthNextjs } from '@convex-dev/auth/ssr/nextjs';
import { ConvexHttpClient } from 'convex/browser';
import type { NextRequest, NextResponse } from 'next/server';
import type { ReactNode } from 'react';
import { api } from '../../convex/_generated/api';
import { convexUrl } from '../data/convex/client';
import { NO_SESSION, type AuthSession } from './port';

function once<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

// Built on first use, not on import: `next build` loads this module with no deployment to point at.
const next = once(() =>
  setupConvexAuthNextjs({
    convexUrl: convexUrl(),
    refreshSession: api.auth.refreshSession,
    isAuthenticated: api.auth.isAuthenticated,
  }),
);

const server = once(() =>
  setupConvexAuthServer({
    convexUrl: convexUrl(),
    refreshSession: api.auth.refreshSession,
    signOut: api.auth.signOut,
    // The whole surface of /auth/signin: finishing a Google sign-in. Starting
    // one mints nothing and goes from the browser straight to the deployment.
    signIn: [api.auth.completeSignInWithGoogle],
    cookieOptions: { secure: process.env.NODE_ENV === 'production' },
  }),
);

/** Who this access token belongs to. */
export async function sessionFor(token: string | null): Promise<AuthSession> {
  if (!token) return NO_SESSION;
  const http = new ConvexHttpClient(convexUrl());
  http.setAuth(token);
  const user = await http.query(api.auth.sessionUser, {});
  if (!user) return NO_SESSION;
  return { user: { id: user.id, email: user.email }, allowed: user.allowed, token };
}

/** The session of the current request (server components and route handlers). */
export async function readSession(): Promise<AuthSession> {
  return sessionFor(await next().convexAuthNextjsAccessToken());
}

/**
 * The proxy: renews the access token before it ends, so everything after it
 * in the request sees a fresh one, and lets `decide` answer with a redirect.
 */
export function authProxy(
  decide: (request: NextRequest, session: AuthSession) => NextResponse | undefined,
): (request: NextRequest) => Promise<NextResponse> {
  return (request) =>
    next().convexAuthNextjsProxy(async (req, ctx) => {
      let session = NO_SESSION;
      try {
        session = await sessionFor(await ctx.getToken());
      } catch (error) {
        // The backend did not answer: treat the request as signed out rather than fail every page.
        console.error('[auth] could not read the session:', error instanceof Error ? error.message : error);
      }
      return decide(req, session);
    })(request);
}

/** The three POST routes the browser side talks to (src/app/auth/). */
export const authRoutes = {
  signIn: (request: Request) => server().convexProxyHandler(request),
  refresh: (request: Request) => server().refreshHandler(request),
  signOut: (request: Request) => server().signOutHandler(request),
};

/** Wraps the app so the browser side of login works (src/app/layout.tsx). */
export function AuthProvider({ children }: { children: ReactNode }) {
  const { ConvexAuthNextjsServerProvider } = next();
  return ConvexAuthNextjsServerProvider({ children });
}
