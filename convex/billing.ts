/**
 * The "billing" domain: the subscription columns of the profile and the
 * idempotency of the payment webhooks (Stripe and LemonSqueezy).
 *
 * Access (docs/plan/2026-12-07-mapa-rls.md):
 *   user_profiles  family A: `customer` reads the caller's own row. The billing
 *                  columns are written only by the server: after Stripe
 *                  creates the customer (`linkStripeCustomer`) and from a
 *                  webhook whose signature Next verified (`processEvent`).
 *                  Under RLS a user could set them on its own row; here no
 *                  userMutation touches them.
 *   processed_stripe_events, processed_lemonsqueezy_events
 *                  family E: service only.
 */

import { v, type Infer } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { serviceMutation, userQuery } from './lib/functions';
import { getRow, insertRow, patchRow } from './lib/rows';

/** The caller's plan and its ids at the payment providers. */
export const customer = userQuery({
  args: {},
  handler: async (ctx) => {
    const profile = await getRow(ctx, 'user_profiles', ctx.user.id);
    return {
      subscription_status: profile?.subscription_status ?? 'free',
      stripe_customer_id: profile?.stripe_customer_id ?? null,
      lemonsqueezy_customer_id: profile?.lemonsqueezy_customer_id ?? null,
      lemonsqueezy_subscription_id: profile?.lemonsqueezy_subscription_id ?? null,
    };
  },
});

/** Remember the Stripe customer the checkout created for this user. No profile, nothing written (as the UPDATE did). */
export const linkStripeCustomer = serviceMutation({
  args: { user_id: v.string(), customer_id: v.string() },
  handler: async (ctx, { user_id, customer_id }) => {
    const profile = await getRow(ctx, 'user_profiles', user_id);
    if (profile) await patchRow(ctx, 'user_profiles', profile, { stripe_customer_id: customer_id });
    return null;
  },
});

const provider = v.union(v.literal('stripe'), v.literal('lemonsqueezy'));

/** Which profiles an event updates: by our user id, or by the provider's customer id. */
const match = v.union(
  v.object({ user_id: v.string() }),
  v.object({ stripe_customer_id: v.string() }),
  v.object({ lemonsqueezy_customer_id: v.string() }),
);

/** The billing columns a webhook may set, and nothing else of the profile. */
const subscriptionPatch = v.object({
  subscription_status: v.optional(v.string()),
  stripe_customer_id: v.optional(v.string()),
  lemonsqueezy_customer_id: v.optional(v.string()),
  lemonsqueezy_subscription_id: v.optional(v.string()),
});

type Match = Infer<typeof match>;

async function profilesMatching(ctx: Pick<MutationCtx, 'db'>, which: Match): Promise<Doc<'user_profiles'>[]> {
  if ('user_id' in which) {
    const profile = await getRow(ctx, 'user_profiles', which.user_id);
    return profile ? [profile] : [];
  }
  if ('stripe_customer_id' in which) {
    return ctx.db
      .query('user_profiles')
      .withIndex('by_stripe_customer', (q) => q.eq('stripe_customer_id', which.stripe_customer_id))
      .collect();
  }
  return ctx.db
    .query('user_profiles')
    .withIndex('by_lemonsqueezy_customer', (q) => q.eq('lemonsqueezy_customer_id', which.lemonsqueezy_customer_id))
    .collect();
}

async function alreadyProcessed(
  ctx: Pick<MutationCtx, 'db'>,
  from: 'stripe' | 'lemonsqueezy',
  event_id: string,
): Promise<boolean> {
  const row =
    from === 'stripe'
      ? await ctx.db.query('processed_stripe_events').withIndex('by_event', (q) => q.eq('event_id', event_id)).first()
      : await ctx.db
          .query('processed_lemonsqueezy_events')
          .withIndex('by_event', (q) => q.eq('event_id', event_id))
          .first();
  return row !== null;
}

/**
 * Apply one verified webhook event, once. In one transaction: if the event
 * was already processed nothing changes and `deduplicated` is true; if not,
 * the update (none for an event the app ignores) is applied to every profile
 * that matches and the event is marked processed. A failure leaves the event
 * unmarked, so the provider's retry applies it (what the routes ordered by
 * hand, now atomic).
 */
export const processEvent = serviceMutation({
  args: {
    provider,
    event_id: v.string(),
    update: v.union(v.object({ match, patch: subscriptionPatch }), v.null()),
  },
  handler: async (ctx, { provider: from, event_id, update }) => {
    if (await alreadyProcessed(ctx, from, event_id)) return { deduplicated: true };
    if (update) {
      for (const profile of await profilesMatching(ctx, update.match)) {
        await patchRow(ctx, 'user_profiles', profile, update.patch);
      }
    }
    if (from === 'stripe') await insertRow(ctx, 'processed_stripe_events', { event_id });
    else await insertRow(ctx, 'processed_lemonsqueezy_events', { event_id });
    return { deduplicated: false };
  },
});
