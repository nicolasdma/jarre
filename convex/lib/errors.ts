/**
 * The errors a Jarre function throws on purpose. The code travels to the Next
 * server as `ConvexError.data` and src/data/convex/client.ts turns it into a
 * `DataError` with the same code.
 */

import { ConvexError } from 'convex/values';

export type JarreErrorCode =
  /** No session, or a session whose profile is gone. */
  | 'unauthenticated'
  /** A session whose account is not on the allow-list, or a wrong service key. */
  | 'forbidden'
  /** The row does not exist, or it belongs to someone else (as with RLS, the two look the same). */
  | 'not_found'
  /** The arguments are valid values but break a rule of the domain. */
  | 'invalid';

export function fail(code: JarreErrorCode, message?: string): never {
  throw new ConvexError({ code, message: message ?? code });
}
