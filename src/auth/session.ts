/**
 * The request's user and its data, answered once per render: server
 * components that call this in the same request (layout, header, page) share
 * one answer. Replaces src/lib/supabase/session.ts (plan 3.2).
 */

import { cache } from 'react';
import { dataForUser, isDataError, type DataAccess } from '../data';
import type { Profile } from '../data/ports/account';
import { readSession } from './convex';
import type { SessionUser } from './port';
import { unmigratedSupabase, type UnmigratedSupabase } from './unmigrated';

export interface Session {
  /** The signed-in, allow-listed user, or null. */
  user: SessionUser | null;
  /** True for a signed-in account that is not on the allow-list (403 instead of 401). */
  forbidden: boolean;
  data: DataAccess;
  /** Throws "ruta sin migrar" on use (plan 5.1). Gone at the cleanup. */
  supabase: UnmigratedSupabase;
}

export const getSession = cache(async (): Promise<Session> => {
  const session = await readSession();
  const allowed = session.user !== null && session.allowed;
  return {
    user: allowed ? session.user : null,
    forbidden: session.user !== null && !session.allowed,
    data: dataForUser(allowed ? session.token : null),
    supabase: unmigratedSupabase(),
  };
});

/** The signed-in user's profile, read once per render. Null when signed out or without a profile. */
export const getProfile = cache(async (): Promise<Profile | null> => {
  const { user, data } = await getSession();
  if (!user) return null;
  try {
    return await data.account.profile();
  } catch (error) {
    if (isDataError(error, 'not_found')) return null;
    throw error;
  }
});
