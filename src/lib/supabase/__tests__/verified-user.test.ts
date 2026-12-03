import { describe, expect, it, vi } from 'vitest';
import { verifiedUser } from '../verified-user';

const clientWith = (result: unknown) => ({ auth: { getClaims: vi.fn().mockResolvedValue(result) } }) as never;

describe('verifiedUser', () => {
  it('returns the id and email of a verified token', async () => {
    const user = await verifiedUser(clientWith({ data: { claims: { sub: 'u1', email: 'a@b.co' } }, error: null }));
    expect(user).toEqual({ id: 'u1', email: 'a@b.co' });
  });

  it('returns null without a session', async () => {
    expect(await verifiedUser(clientWith({ data: null, error: null }))).toBeNull();
  });

  it('returns null when the token does not verify', async () => {
    expect(await verifiedUser(clientWith({ data: null, error: new Error('Invalid JWT signature') }))).toBeNull();
  });

  it('never asks the auth server for the user', async () => {
    const getUser = vi.fn();
    const client = { auth: { getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'u1' } }, error: null }), getUser } } as never;
    expect(await verifiedUser(client)).toEqual({ id: 'u1', email: null });
    expect(getUser).not.toHaveBeenCalled();
  });
});
