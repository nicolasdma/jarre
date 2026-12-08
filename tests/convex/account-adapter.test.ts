/**
 * The account adapter against the real functions: what a route gets from
 * `ctx.data.account`. The transport hands each call to convex-test instead of
 * HTTP; everything above it is the code that runs in production.
 */

import { describe, expect, it } from 'vitest';
import { dataForService, dataForUser, isDataError } from '../../src/data';
import type { Transport } from '../../src/data/convex/client';
import { GUEST, harness, OWNER, SERVICE_KEY } from './harness';

async function setup() {
  const h = await harness();
  const callers = { owner: h.owner, outsider: h.outsider } as const;
  const as = (token: string | null) => (token ? callers[token as keyof typeof callers] : h.anonymous);
  const transport: Transport = {
    query: (ref, args, token) => as(token).query(ref, args as never),
    mutation: (ref, args, token) => as(token).mutation(ref, args as never),
    action: (ref, args, token) => as(token).action(ref, args as never),
  };
  return transport;
}

describe('data.account on Convex', () => {
  it('reads and changes the signed-in user\'s profile', async () => {
    process.env.JARRE_SERVICE_KEY = SERVICE_KEY;
    const data = dataForUser('owner', await setup());
    expect((await data.account.profile()).id).toBe(OWNER.id);
    expect(await data.account.language()).toBe('es');
    await data.account.setLanguage('en');
    expect(await data.account.language()).toBe('en');
  });

  it('turns the backend\'s refusals into DataError with their code', async () => {
    const transport = await setup();
    const noSession = await dataForUser(null, transport).account.profile().catch((e) => e);
    expect(isDataError(noSession, 'unauthenticated')).toBe(true);
    const offList = await dataForUser('outsider', transport).account.profile().catch((e) => e);
    expect(isDataError(offList, 'forbidden')).toBe(true);
  });

  it('a script reads any profile with the service key, and has no user', async () => {
    process.env.JARRE_SERVICE_KEY = SERVICE_KEY;
    const data = dataForService(await setup());
    expect((await data.account.profileOf(GUEST.id))?.id).toBe(GUEST.id);
    expect(isDataError(await data.account.profile().catch((e) => e), 'unauthenticated')).toBe(true);
  });
});
