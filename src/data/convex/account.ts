/**
 * The "account" adapter. Front H owns it after phase 0 (plan 5.3).
 */

import { api } from '../../../convex/_generated/api';
import type { AccountPort } from '../ports/account';
import type { Language } from '../types';
import type { AdapterContext } from './client';

export function accountAdapter({ user, service }: AdapterContext): AccountPort {
  return {
    profile: () => user.query(api.account.profile, {}),
    language: async () => ((await user.query(api.account.profile, {})).language === 'en' ? 'en' : 'es') satisfies Language,
    setLanguage: async (language) => {
      await user.mutation(api.account.setLanguage, { language });
    },
    profileOf: (user_id) => service.query(api.account.profileOf, { user_id }),
  };
}
