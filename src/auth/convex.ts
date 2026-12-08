/**
 * Login on the server, with Convex Auth (plan 2.3). With ./convex-client.tsx,
 * the only files outside src/data/convex/ and convex/ that import the SDK.
 *
 * The session is two httpOnly cookies the proxy keeps fresh. Who it belongs to
 * is asked to the backend (`auth.sessionUser`), which reads the session row:
 * a signed-out or revoked session is nobody at once.
 */

import { setupConvexAuthServer, writeAuthCookies, type AuthCookieOptions } from '@convex-dev/auth/ssr';
import { setupConvexAuthNextjs } from '@convex-dev/auth/ssr/nextjs';
import { ConvexHttpClient } from 'convex/browser';
import { NextResponse, type NextRequest } from 'next/server';
import type { ReactNode } from 'react';
import { api } from '../../convex/_generated/api';
import { convexUrl } from '../data/convex/client';
import { authMode } from '../lib/auth-mode';
import { openOwnerSession, opensSession, type SessionTokens } from './open-mode';
import { NO_SESSION, type AuthSession } from './port';

function once<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

/** One set of cookie attributes for every place a session cookie is written. */
function cookieOptions(): AuthCookieOptions {
  return { secure: process.env.NODE_ENV === 'production' };
}

// Built on first use, not on import: `next build` loads this module with no deployment to point at.
const next = once(() =>
  setupConvexAuthNextjs({
    convexUrl: convexUrl(),
    refreshSession: api.auth.refreshSession,
    isAuthenticated: api.auth.isAuthenticated,
    cookieOptions: cookieOptions(),
  }),
);

const server = once(() =>
  setupConvexAuthServer({
    convexUrl: convexUrl(),
    refreshSession: api.auth.refreshSession,
    signOut: api.auth.signOut,
    // The whole surface of /auth/signin: finishing a Google sign-in. Starting
    // one mints nothing and goes from the browser straight to the deployment.
    // `signInAsOwner` (open mode) is not here: only this server calls it, below.
    signIn: [api.auth.completeSignInWithGoogle],
    cookieOptions: cookieOptions(),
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

/** Open mode: the owner's session, asked to the backend with this server's secret (./open-mode.ts). */
function openSession(): Promise<SessionTokens | null> {
  return openOwnerSession({
    secret: process.env.JARRE_OPEN_SIGNIN_SECRET,
    signIn: (secret) => new ConvexHttpClient(convexUrl()).mutation(api.auth.signInAsOwner, { secret }),
  });
}

/** Open mode, and the session could not be opened: say so instead of sending the visitor to a login that is not there. */
function sessionUnavailable(): NextResponse {
  return new NextResponse('Jarre no pudo abrir la sesión. Probá de nuevo en un momento.\nJarre could not open a session. Try again in a moment.\n', {
    status: 503,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '30' },
  });
}

/**
 * The proxy: renews the access token before it ends, so everything after it
 * in the request sees a fresh one, and lets `decide` answer with a redirect.
 *
 * In open mode (src/lib/auth-mode.ts) a page asked for without a session gets
 * the owner's first: `decide` and the page see it in this same request, and
 * its two cookies leave with the response.
 */
export function authProxy(
  decide: (request: NextRequest, session: AuthSession) => NextResponse | undefined,
): (request: NextRequest) => Promise<NextResponse> {
  return async (request) => {
    let opened: SessionTokens | null = null;
    const response = await next().convexAuthNextjsProxy(async (req, ctx) => {
      let session = NO_SESSION;
      try {
        session = await sessionFor(await ctx.getToken());
      } catch (error) {
        // The backend did not answer: treat the request as signed out rather than fail every page.
        console.error('[auth] could not read the session:', error instanceof Error ? error.message : error);
      }
      if (!session.user && authMode() === 'open' && opensSession({ method: req.method, pathname: req.nextUrl.pathname, headers: req.headers })) {
        opened = await openSession();
        try {
          if (opened) session = await sessionFor(opened.accessToken);
        } catch (error) {
          console.error('[auth] could not read the session:', error instanceof Error ? error.message : error);
        }
        if (!session.user) return sessionUnavailable();
      }
      return decide(req, session);
    })(request);
    // After the library applied its own cookie changes (it clears the cookies of a dead session).
    if (opened) {
      await writeAuthCookies(
        {
          get: (name) => response.cookies.get(name)?.value,
          set: (name, value, options) => void response.cookies.set(name, value, options),
          delete: (name, options) => void response.cookies.delete({ name, ...options }),
        },
        opened,
        cookieOptions(),
      );
    }
    return response;
  };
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
