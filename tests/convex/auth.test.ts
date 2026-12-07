import { describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { siteUrlFor } from '../../convex/auth';
import { bareConvex, errorCode, GUEST, harness, openSession, OUTSIDER, OWNER, seedProfile } from './harness';

const google = (email: string, emailVerified = true, name = 'Someone') => ({
  method: { name: 'google' as const, profile: { id: `google-${email}`, email, emailVerified, name } },
});

describe('users.createUser (first Google sign-in)', () => {
  it('adopts the profile with the same verified email: the id of always survives', async () => {
    const t = bareConvex();
    const guestId = await seedProfile(t, GUEST);
    expect(await t.mutation(internal.users.createUser, google('Guest@Example.com'))).toBe(guestId);
    expect(await t.run((ctx) => ctx.db.query('user_profiles').collect())).toHaveLength(1);
  });

  it('refuses an unverified email, even of an existing profile', async () => {
    const t = bareConvex();
    await seedProfile(t, OWNER);
    expect(await errorCode(t.mutation(internal.users.createUser, google(OWNER.email, false)))).toBe('forbidden');
  });

  it('refuses an email with no profile while sign-up is closed', async () => {
    const t = bareConvex();
    expect(await errorCode(t.mutation(internal.users.createUser, google('new@example.com')))).toBe('forbidden');
    expect(await t.run((ctx) => ctx.db.query('user_profiles').collect())).toHaveLength(0);
  });

  it('creates a profile with the defaults when the deployment opens sign-up', async () => {
    const t = bareConvex();
    vi.stubEnv('JARRE_ALLOW_SIGNUP', '1');
    const id = await t.mutation(internal.users.createUser, google('new@example.com', true, 'Ada'));
    const created = await t.run((ctx) => ctx.db.get(id));
    expect(created).toMatchObject({ email: 'new@example.com', display_name: 'Ada', current_phase: '1', language: 'es', total_xp: 0 });
  });
});

describe('users.onSignIn (every sign-in)', () => {
  it('lets an allow-listed account in and refuses the rest', async () => {
    const t = bareConvex();
    const ownerId = await seedProfile(t, OWNER);
    const outsiderId = await seedProfile(t, OUTSIDER);
    expect(await t.mutation(internal.users.onSignIn, { ...google(OWNER.email), userId: ownerId })).toBeNull();
    expect(await errorCode(t.mutation(internal.users.onSignIn, { ...google(OUTSIDER.email), userId: outsiderId }))).toBe('forbidden');
  });
});

describe('auth.sessionUser', () => {
  it('says who is signed in and whether the account is allowed', async () => {
    const { anonymous, owner, outsider } = await harness();
    expect(await anonymous.query(api.auth.sessionUser, {})).toBeNull();
    expect(await owner.query(api.auth.sessionUser, {})).toEqual({ id: OWNER.id, email: OWNER.email, allowed: true });
    expect(await outsider.query(api.auth.sessionUser, {})).toEqual({ id: OUTSIDER.id, email: OUTSIDER.email, allowed: false });
  });

  it('a signed-out session stops working at once, with the same token', async () => {
    const { t, profileIds } = await harness();
    const { tokens, as: owner } = await openSession(t, profileIds.owner);
    expect((await owner.query(api.account.profile, {})).id).toBe(OWNER.id);
    await owner.mutation(api.auth.signOut, { refreshToken: tokens.refreshToken });
    expect(await owner.query(api.auth.sessionUser, {})).toBeNull();
    expect(await errorCode(owner.query(api.account.profile, {}))).toBe('unauthenticated');
  });
});

describe('SITE_URL', () => {
  it('a cloud deployment without it fails loudly instead of returning sign-ins to localhost', () => {
    expect(() => siteUrlFor(undefined, 'https://happy-otter-123.convex.cloud')).toThrow(/SITE_URL is not set/);
    expect(() => siteUrlFor('', 'https://happy-otter-123.convex.cloud')).toThrow(/SITE_URL is not set/);
  });

  it('a local backend falls back to the dev server; a set value always wins', () => {
    expect(siteUrlFor(undefined, 'http://127.0.0.1:3220')).toBe('http://localhost:3000');
    expect(siteUrlFor('https://jarre.example', 'https://happy-otter-123.convex.cloud')).toBe('https://jarre.example');
  });
});
