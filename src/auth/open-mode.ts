/**
 * Open mode on the Next server (owner, 2026-12-07; src/lib/auth-mode.ts): a
 * page asked for without a session gets the owner's, so nobody sees a login
 * screen. The session itself is minted by the backend (`auth.signInAsOwner`,
 * convex/auth.ts), which is what decides who the owner is and whether the
 * deployment is open at all; this side only presents the secret.
 *
 * JARRE_OPEN_SIGNIN_SECRET is read here, on the server, and goes nowhere but
 * that one backend call: it is never in a response, a cookie, a log line or a
 * NEXT_PUBLIC_ variable.
 *
 * No Next and no Convex in this file: ./convex.ts wires it to both.
 */

/** The tokens of a new session, as the backend returns them. */
export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  refreshTokenExpiresAt: number;
  userId: string;
}

export interface OpenModeRequest {
  method: string;
  pathname: string;
  headers: { get(name: string): string | null };
}

/** Same floor as the backend's (convex/auth.ts): a shorter secret is refused there too. */
const SECRET_MIN_LENGTH = 32;

/**
 * Whether this request may open the owner's session: a page being opened, and
 * nothing else.
 *
 * - Only GET and HEAD. A write that arrives without a session stays a 401: a
 *   form on another site posts without this site's cookies (SameSite=Lax), and
 *   opening a session for it would let that site act as the owner.
 * - Not /api/ (same reason, and a script polling an API would open a session
 *   per call), not /auth/ (the session routes) and not Next's own files.
 * - Not a prefetch: the browser may never show that page.
 */
export function opensSession(request: OpenModeRequest): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const path = request.pathname;
  if (path.startsWith('/api/') || path.startsWith('/auth/') || path.startsWith('/_next/')) return false;
  const purpose = `${request.headers.get('purpose') ?? ''} ${request.headers.get('sec-purpose') ?? ''}`;
  if (/prefetch/i.test(purpose) || request.headers.get('next-router-prefetch') !== null) return false;
  return true;
}

/**
 * Ask the backend for the owner's session. Null when it cannot be opened: no
 * secret on this server, or the backend refused (wrong secret, the deployment
 * is not in open mode, no owner configured). The reason is logged without the
 * secret; the caller answers 503.
 */
export async function openOwnerSession(deps: {
  secret: string | undefined;
  signIn: (secret: string) => Promise<{ tokens: SessionTokens }>;
  log?: (message: string) => void;
}): Promise<SessionTokens | null> {
  const log = deps.log ?? ((message: string) => console.error(message));
  const secret = deps.secret?.trim();
  if (!secret || secret.length < SECRET_MIN_LENGTH) {
    log('[auth] open mode: JARRE_OPEN_SIGNIN_SECRET is not set on this server (or is shorter than 32 characters)');
    return null;
  }
  try {
    const { tokens } = await deps.signIn(secret);
    return tokens;
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    // The message of a refused call names the function and the code, never the argument; drop the secret anyway.
    log(`[auth] open mode: the backend did not open the owner's session: ${text.split(secret).join('[secret]')}`);
    return null;
  }
}
