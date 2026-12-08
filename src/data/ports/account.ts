/**
 * The "account" port: the user's profile. Complete since phase 0; front H owns
 * it from there on (plan 5.3).
 */

import type { Language, Row } from '../types';

export type Profile = Row<'user_profiles'>;

export interface AccountPort {
  /** The signed-in user's profile. Fails `not_found` if the account has none. */
  profile(): Promise<Profile>;
  /** The language of the interface and the lessons for the signed-in user. */
  language(): Promise<Language>;
  setLanguage(language: Language): Promise<void>;
  /** Any user's profile, for the server acting on its own (webhooks, limits, scripts). Null if none. */
  profileOf(user_id: string): Promise<Profile | null>;
}
