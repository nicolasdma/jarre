/**
 * Who is signed in.
 *
 * The access token is verified here, on this server, against the project's
 * public signing keys (`auth.getClaims()`): no round trip to the auth server.
 * `auth.getUser()` asks the auth server every time, and the proxy, the layout,
 * the header and the page each asked: four round trips before any data.
 * The keys are fetched once and kept ten minutes by supabase-js; a project
 * that still signs with a shared secret falls back to asking the auth server.
 *
 * The trade: a session revoked elsewhere stays valid here until its token
 * expires (one hour at most). Row level security still checks every query.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

export interface SessionUser {
  id: string;
  email: string | null;
}

/** The signed-in user of this client's session, or null. Refreshes an expired token. */
export async function verifiedUser(supabase: Pick<SupabaseClient, 'auth'>): Promise<SessionUser | null> {
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub) return null;
  return { id: claims.sub, email: typeof claims.email === 'string' ? claims.email : null };
}
