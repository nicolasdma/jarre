/**
 * The request's Supabase client and its user (verified-user.ts), answered once
 * per render: server components that call this in the same request (layout,
 * header, page) share one client and one answer.
 */

import { cache } from 'react';
import { TABLES } from '@/lib/db/tables';
import { createClient } from './server';
import { verifiedUser } from './verified-user';

export const getSession = cache(async () => {
  const supabase = await createClient();
  const user = await verifiedUser(supabase);
  return { supabase, user };
});

/**
 * The signed-in user's profile row, read once per render and shared by
 * whoever needs it (the header, the page). Null when signed out.
 */
export const getProfile = cache(async () => {
  const { supabase, user } = await getSession();
  if (!user) return null;
  const { data } = await supabase
    .from(TABLES.userProfiles)
    .select('language, current_phase, subscription_status, streak_days, total_xp, xp_level')
    .eq('id', user.id)
    .single();
  return data;
});
