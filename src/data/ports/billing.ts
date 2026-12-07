/**
 * The "billing" port: the subscription columns of the profile and the
 * payment webhooks (Stripe and LemonSqueezy, both kept: owner, 2026-12-07).
 * Nothing here names the backend.
 */

import type { Row } from '../types';

type Profile = Row<'user_profiles'>;

/** The signed-in user's plan and its ids at the payment providers. */
export type BillingCustomer = Pick<
  Profile,
  'subscription_status' | 'stripe_customer_id' | 'lemonsqueezy_customer_id' | 'lemonsqueezy_subscription_id'
>;

/** Which profiles a webhook event updates: by our user id, or by the provider's customer id. */
export type SubscriptionMatch =
  | { user_id: string }
  | { stripe_customer_id: string }
  | { lemonsqueezy_customer_id: string };

/** The billing columns a webhook may set. */
export type SubscriptionPatch = Partial<
  Pick<Profile, 'subscription_status'> & {
    stripe_customer_id: string;
    lemonsqueezy_customer_id: string;
    lemonsqueezy_subscription_id: string;
  }
>;

export type BillingProvider = 'stripe' | 'lemonsqueezy';

export interface BillingPort {
  /** The signed-in user's plan and provider ids (checkout, portal). */
  customer(): Promise<BillingCustomer>;
  /** Server only: remember the Stripe customer the checkout created for this user. */
  linkStripeCustomer(user_id: string, customer_id: string): Promise<void>;
  /**
   * Server only, after the route verified the provider's signature: apply the
   * event's update (null for an event the app ignores) and mark the event
   * processed, in one transaction. `deduplicated` is true, and nothing
   * changes, when the event was already processed.
   */
  processEvent(
    provider: BillingProvider,
    event_id: string,
    update: { match: SubscriptionMatch; patch: SubscriptionPatch } | null,
  ): Promise<{ deduplicated: boolean }>;
}
