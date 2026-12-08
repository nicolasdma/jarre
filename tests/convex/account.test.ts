import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { errorCode, GUEST, harness, OWNER, service, wrongService } from './harness';

describe('account.profile', () => {
  it('returns the caller\'s own profile, without Convex fields', async () => {
    const { owner, guest } = await harness();
    const mine = await owner.query(api.account.profile, {});
    expect(mine.id).toBe(OWNER.id);
    expect(mine.language).toBe('es');
    expect(mine).not.toHaveProperty('_id');
    expect((await guest.query(api.account.profile, {})).id).toBe(GUEST.id);
  });

  it('refuses a caller with no session', async () => {
    const { anonymous } = await harness();
    expect(await errorCode(anonymous.query(api.account.profile, {}))).toBe('unauthenticated');
  });

  it('refuses a signed-in account that is not on the allow-list', async () => {
    const { outsider } = await harness();
    expect(await errorCode(outsider.query(api.account.profile, {}))).toBe('forbidden');
  });
});

describe('account.setLanguage', () => {
  it('changes only the caller\'s profile and touches updated_at', async () => {
    const { owner, guest } = await harness();
    const before = await owner.query(api.account.profile, {});
    await owner.mutation(api.account.setLanguage, { language: 'en' });
    const after = await owner.query(api.account.profile, {});
    expect(after.language).toBe('en');
    expect(after.updated_at >= before.updated_at).toBe(true);
    expect((await guest.query(api.account.profile, {})).language).toBe('es');
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await harness();
    expect(await errorCode(anonymous.mutation(api.account.setLanguage, { language: 'en' }))).toBe('unauthenticated');
    expect(await errorCode(outsider.mutation(api.account.setLanguage, { language: 'en' }))).toBe('forbidden');
  });
});

describe('account.profileOf (service)', () => {
  it('reads any profile with the service key', async () => {
    const { anonymous } = await harness();
    expect((await anonymous.query(api.account.profileOf, { ...service, user_id: GUEST.id }))?.id).toBe(GUEST.id);
    expect(await anonymous.query(api.account.profileOf, { ...service, user_id: 'nobody' })).toBeNull();
  });

  it('refuses a wrong key, even from a signed-in user', async () => {
    const { owner } = await harness();
    expect(await errorCode(owner.query(api.account.profileOf, { ...wrongService, user_id: GUEST.id }))).toBe('forbidden');
  });
});
