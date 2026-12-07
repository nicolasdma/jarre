/**
 * The signed-in user's language and phase, as the routes that build a prompt
 * read them.
 *
 * Integration seam (front H, 2026-12-07): the first argument is a DataAccess
 * (`ctx.data`, `getSession().data`). Routes not converted yet still pass the
 * old `supabase` and a user id; that shape still compiles and throws "Ruta sin
 * migrar" on use. Once every caller passes `data`, the union and the unused
 * `userId` go (the profile read is always the signed-in user's).
 */

import type { UnmigratedSupabase } from '@/auth/unmigrated';
import { isDataError, type DataAccess } from '@/data';
import type { Profile } from '@/data/ports/account';
import type { SupportedLanguage } from '@/lib/llm/prompts';

export type ProfileSource = Pick<DataAccess, 'account'> | UnmigratedSupabase;

/** The profile, or null if the account has none (the defaults apply then, as before). */
async function ownProfile(source: ProfileSource): Promise<Profile | null> {
  try {
    return await (source as Pick<DataAccess, 'account'>).account.profile();
  } catch (error) {
    if (isDataError(error, 'not_found')) return null;
    throw error;
  }
}

/** The user's language preference. Defaults to 'es' if not set. */
export async function getUserLanguage(source: ProfileSource, userId?: string): Promise<SupportedLanguage> {
  void userId;
  const profile = await ownProfile(source);
  return (profile?.language === 'en' ? 'en' : 'es') satisfies SupportedLanguage;
}

/** The user's language and current phase in one read. Defaults: 'es' and '1'. */
export async function getUserProfile(
  source: ProfileSource,
  userId?: string,
): Promise<{ language: SupportedLanguage; currentPhase: string }> {
  void userId;
  const profile = await ownProfile(source);
  return {
    language: profile?.language === 'en' ? 'en' : 'es',
    currentPhase: profile?.current_phase || '1',
  };
}
