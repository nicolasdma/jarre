/**
 * What the app asks of login (plan 3.2). The implementation is Convex Auth
 * with Google only (./convex.ts on the server, ./convex-client.tsx in the
 * browser); the rest of the app imports ./session, ./server and ./client and
 * never learns that.
 */

export interface SessionUser {
  /** The user's id of always: the UUID every `user_id` holds. */
  id: string;
  email: string | null;
}

export interface AuthSession {
  /** Who is signed in, allowed or not. Null with no session. */
  user: SessionUser | null;
  /** Whether the account is on the allow-list (src/lib/api/allow-list.ts). */
  allowed: boolean;
  /** The access token the data layer calls the backend with. */
  token: string | null;
}

export const NO_SESSION: AuthSession = { user: null, allowed: false, token: null };

/** Why a sign-in did not finish, for the login page to word. */
export type SignInError = 'not_allowed' | 'cancelled' | 'expired' | 'failed';

/** The browser side. */
export interface AuthActions {
  /** Leaves the page for Google and comes back to /login, which sends the user on to `redirectPath`. */
  signInWithGoogle(redirectPath: string): Promise<void>;
  signOut(): Promise<void>;
  /** True once a session exists in this browser. */
  signedIn: boolean;
  /** Why the last sign-in failed, or null. */
  error: SignInError | null;
}
