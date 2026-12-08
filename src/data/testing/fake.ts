/**
 * A fake DataAccess for route and library tests (plan 6.1): no backend, no
 * network. A test passes only the methods its route uses; any other call
 * throws with the name of what was not stubbed.
 *
 *   const data = fakeData({ review: { due: async () => [card] } });
 *   const response = await handler(request, fakeAuthContext({ data }));
 *
 * `account` works out of the box on an in-memory profile.
 *
 * Shared file: closed in phase 0 (plan 5.1).
 */

import type { DataAccess, Domain } from '../index';
import type { AccountPort, Profile } from '../ports/account';

export const FAKE_USER = { id: '11111111-1111-4111-8111-111111111111', email: 'owner@example.com' } as const;

export type FakeOverrides = { [D in Domain]?: Partial<DataAccess[D]> };

export function fakeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: FAKE_USER.id,
    email: FAKE_USER.email,
    display_name: 'Test',
    current_phase: '1',
    total_evaluations: 0,
    streak_days: 0,
    last_active_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    language: 'es',
    total_xp: 0,
    xp_level: 1,
    daily_xp_earned: 0,
    daily_xp_date: '2026-01-01',
    daily_xp_target: 50,
    longest_streak: 0,
    stripe_customer_id: null,
    subscription_status: 'free',
    lemonsqueezy_customer_id: null,
    lemonsqueezy_subscription_id: null,
    ...overrides,
  };
}

function fakeAccount(initial: Profile): AccountPort {
  let profile = initial;
  return {
    profile: async () => profile,
    language: async () => (profile.language === 'en' ? 'en' : 'es'),
    setLanguage: async (language) => {
      profile = { ...profile, language };
    },
    profileOf: async (user_id) => (user_id === profile.id ? profile : null),
  };
}

function domain<D extends Domain>(name: D, methods: Partial<DataAccess[D]> = {}): DataAccess[D] {
  return new Proxy(methods as DataAccess[D], {
    get(target, key, receiver) {
      if (typeof key === 'symbol' || key in target || key === 'then') return Reflect.get(target, key, receiver);
      return () => {
        throw new Error(`fakeData: ${name}.${key} was called but not stubbed`);
      };
    },
  });
}

export function fakeData(overrides: FakeOverrides = {}, profile: Profile = fakeProfile()): DataAccess {
  const names: Domain[] = [
    'account', 'billing', 'content', 'contentWrite', 'evaluations', 'files', 'insights', 'notes', 'pipeline',
    'progress', 'review', 'screens', 'translations', 'tutorMemory', 'usage', 'userResources', 'voice',
  ];
  const data = {} as Record<Domain, unknown>;
  for (const name of names) data[name] = domain(name, overrides[name]);
  data.account = domain('account', { ...fakeAccount(profile), ...overrides.account });
  return data as DataAccess;
}
