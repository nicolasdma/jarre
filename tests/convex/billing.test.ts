/**
 * The billing domain (front H): a repeated webhook changes nothing, each
 * event updates the profiles it names and only those, the billing columns are
 * written only with the service key, and a user reads only its own plan.
 */

import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { errorCode, GUEST, harness, OWNER, service, wrongService, type TestConvex } from './harness';

async function profile(t: TestConvex, id: string) {
  return t.run(async (ctx) => ctx.db.query('user_profiles').withIndex('by_id_key', (q) => q.eq('id', id)).unique());
}

describe('billing.customer', () => {
  it('reads the caller\'s own plan and ids', async () => {
    const { owner, guest, anonymous } = await harness();
    await anonymous.mutation(api.billing.linkStripeCustomer, { ...service, user_id: OWNER.id, customer_id: 'cus_owner' });
    expect(await owner.query(api.billing.customer, {})).toEqual({
      subscription_status: 'free',
      stripe_customer_id: 'cus_owner',
      lemonsqueezy_customer_id: null,
      lemonsqueezy_subscription_id: null,
    });
    expect((await guest.query(api.billing.customer, {})).stripe_customer_id).toBeNull();
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await harness();
    expect(await errorCode(anonymous.query(api.billing.customer, {}))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.billing.customer, {}))).toBe('forbidden');
  });
});

describe('billing.linkStripeCustomer (service)', () => {
  it('refuses a signed-in user setting its own customer id', async () => {
    const { owner } = await harness();
    expect(
      await errorCode(owner.mutation(api.billing.linkStripeCustomer, { ...wrongService, user_id: OWNER.id, customer_id: 'x' })),
    ).toBe('forbidden');
  });

  it('writes nothing for a user with no profile', async () => {
    const { anonymous, t } = await harness();
    await anonymous.mutation(api.billing.linkStripeCustomer, { ...service, user_id: 'nobody', customer_id: 'cus_x' });
    expect(await t.run((ctx) => ctx.db.query('user_profiles').withIndex('by_stripe_customer', (q) => q.eq('stripe_customer_id', 'cus_x')).collect())).toEqual([]);
  });
});

describe('billing.processEvent (service)', () => {
  it('applies a Stripe checkout by user id and marks the event; the same event again changes nothing', async () => {
    const { anonymous, t } = await harness();
    const update = {
      match: { user_id: OWNER.id },
      patch: { stripe_customer_id: 'cus_1', subscription_status: 'active' },
    };
    expect(await anonymous.mutation(api.billing.processEvent, { ...service, provider: 'stripe', event_id: 'evt_1', update })).toEqual({
      deduplicated: false,
    });
    expect((await profile(t, OWNER.id))?.subscription_status).toBe('active');

    // A later event cancels; then the first one arrives again (a Stripe retry).
    await anonymous.mutation(api.billing.processEvent, {
      ...service,
      provider: 'stripe',
      event_id: 'evt_2',
      update: { match: { stripe_customer_id: 'cus_1' }, patch: { subscription_status: 'canceled' } },
    });
    expect(await anonymous.mutation(api.billing.processEvent, { ...service, provider: 'stripe', event_id: 'evt_1', update })).toEqual({
      deduplicated: true,
    });
    expect((await profile(t, OWNER.id))?.subscription_status).toBe('canceled');
    expect((await profile(t, GUEST.id))?.subscription_status).toBe('free');
    const marks = await t.run((ctx) => ctx.db.query('processed_stripe_events').collect());
    expect(marks.map((m) => m.event_id).sort()).toEqual(['evt_1', 'evt_2']);
  });

  it('keeps the two providers\' event ids apart and matches LemonSqueezy by its customer id', async () => {
    const { anonymous, t } = await harness();
    await anonymous.mutation(api.billing.processEvent, {
      ...service,
      provider: 'lemonsqueezy',
      event_id: 'wh_1',
      update: {
        match: { user_id: GUEST.id },
        patch: { subscription_status: 'active', lemonsqueezy_customer_id: '77', lemonsqueezy_subscription_id: 's1' },
      },
    });
    // The same id from the other provider is a different event.
    expect(
      await anonymous.mutation(api.billing.processEvent, { ...service, provider: 'stripe', event_id: 'wh_1', update: null }),
    ).toEqual({ deduplicated: false });
    await anonymous.mutation(api.billing.processEvent, {
      ...service,
      provider: 'lemonsqueezy',
      event_id: 'wh_2',
      update: { match: { lemonsqueezy_customer_id: '77' }, patch: { subscription_status: 'past_due' } },
    });
    const guest = await profile(t, GUEST.id);
    expect([guest?.subscription_status, guest?.lemonsqueezy_subscription_id]).toEqual(['past_due', 's1']);
    expect((await profile(t, OWNER.id))?.subscription_status).toBe('free');
  });

  it('marks an ignored event, so its retry is deduplicated', async () => {
    const { anonymous } = await harness();
    const args = { ...service, provider: 'stripe' as const, event_id: 'evt_ignored', update: null };
    expect((await anonymous.mutation(api.billing.processEvent, args)).deduplicated).toBe(false);
    expect((await anonymous.mutation(api.billing.processEvent, args)).deduplicated).toBe(true);
  });

  it('refuses without the service key: a user cannot make itself active', async () => {
    const { owner, t } = await harness();
    expect(
      await errorCode(
        owner.mutation(api.billing.processEvent, {
          ...wrongService,
          provider: 'stripe',
          event_id: 'evt_forged',
          update: { match: { user_id: OWNER.id }, patch: { subscription_status: 'active' } },
        }),
      ),
    ).toBe('forbidden');
    expect((await profile(t, OWNER.id))?.subscription_status).toBe('free');
  });

  it('accepts only the billing columns in a patch', async () => {
    const { anonymous } = await harness();
    const call = anonymous.mutation(api.billing.processEvent, {
      ...service,
      provider: 'stripe',
      event_id: 'evt_bad',
      // @ts-expect-error: total_xp is not a billing column
      update: { match: { user_id: OWNER.id }, patch: { total_xp: 1_000_000 } },
    });
    await expect(call).rejects.toThrow();
  });
});
