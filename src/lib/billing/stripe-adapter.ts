/**
 * Jarre - Stripe Adapter
 *
 * Extracted Stripe-specific checkout and portal logic.
 * Imported dynamically by provider.ts when BILLING_PROVIDER=stripe.
 */

import type { CheckoutParams, PortalParams } from './params';
import { getStripe } from './stripe';

export async function createCheckoutUrl({
  userId,
  userEmail,
  origin,
  data,
}: CheckoutParams): Promise<string> {
  const stripe = getStripe();
  const priceId = process.env.STRIPE_PRICE_ID;
  if (!priceId) {
    throw new Error('Stripe is not configured');
  }

  let customerId = (await data.billing.customer()).stripe_customer_id;

  if (!customerId) {
    const customer = await stripe.customers.create({
      email: userEmail,
      metadata: { user_id: userId },
    });
    customerId = customer.id;

    await data.billing.linkStripeCustomer(userId, customerId);
  }

  const session = await stripe.checkout.sessions.create({
    customer: customerId,
    mode: 'subscription',
    line_items: [{ price: priceId, quantity: 1 }],
    metadata: { user_id: userId },
    success_url: `${origin}/profile?billing=success`,
    cancel_url: `${origin}/profile`,
  });

  return session.url!;
}

export async function createPortalUrl({
  origin,
  data,
}: PortalParams): Promise<string> {
  const stripe = getStripe();

  const { stripe_customer_id } = await data.billing.customer();
  if (!stripe_customer_id) {
    throw new Error('No billing account found');
  }

  const session = await stripe.billingPortal.sessions.create({
    customer: stripe_customer_id,
    return_url: `${origin}/profile`,
  });

  return session.url;
}
