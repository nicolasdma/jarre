/**
 * How a session appears (owner, 2026-12-07). One switch, JARRE_AUTH_MODE, read
 * by the Next server and by the Convex deployment (set it in both):
 *
 *   open    (default: unset or empty) whoever opens the URL uses Jarre as the
 *           owner. There is no login screen: the Next server signs in as the
 *           configured owner when a page is asked for without a session
 *           (src/auth/open-mode.ts, convex/auth.ts `signInAsOwner`).
 *   google  sign in with Google; only allow-listed accounts get in.
 *
 * Only how the session is opened changes: every function keeps checking the
 * session and the allow-list as before, so going back to login is this flag.
 * Any other value means `google`: a typo closes the app, it never opens it.
 */

export type AuthMode = 'open' | 'google';

export function parseAuthMode(raw: string | undefined | null): AuthMode {
  const value = (raw ?? '').trim().toLowerCase();
  return value === '' || value === 'open' ? 'open' : 'google';
}

/** The mode of this process (the Next server). Convex reads its own env with `parseAuthMode`. */
export function authMode(): AuthMode {
  return parseAuthMode(process.env.JARRE_AUTH_MODE);
}
