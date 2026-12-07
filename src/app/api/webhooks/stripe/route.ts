import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { dataForService } from '@/data';
import type { SubscriptionMatch, SubscriptionPatch } from '@/data/ports/billing';
import { getStripe } from '@/lib/billing/stripe';

type Update = { match: SubscriptionMatch; patch: SubscriptionPatch } | null;

/** Our status for a Stripe subscription status. */
function mapStatus(stripeStatus: Stripe.Subscription.Status): string {
  if (stripeStatus === 'active' || stripeStatus === 'trialing') return 'active';
  if (stripeStatus === 'past_due') return 'past_due';
  if (stripeStatus === 'canceled' || stripeStatus === 'unpaid') return 'canceled';
  return 'free';
}

/** What a verified event changes in the profiles; null for an event the app ignores. */
function updateFor(event: Stripe.Event): Update {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session;
      const customerId = session.customer as string;
      if (!customerId) return null;
      // Primary: match by user_id from session metadata.
      if (session.metadata?.user_id) {
        return {
          match: { user_id: session.metadata.user_id },
          patch: { stripe_customer_id: customerId, subscription_status: 'active' },
        };
      }
      // Fallback: match by stripe_customer_id (set during checkout).
      return { match: { stripe_customer_id: customerId }, patch: { subscription_status: 'active' } };
    }
    case 'customer.subscription.updated': {
      const subscription = event.data.object as Stripe.Subscription;
      return {
        match: { stripe_customer_id: subscription.customer as string },
        patch: { subscription_status: mapStatus(subscription.status) },
      };
    }
    case 'customer.subscription.deleted': {
      const subscription = event.data.object as Stripe.Subscription;
      return { match: { stripe_customer_id: subscription.customer as string }, patch: { subscription_status: 'canceled' } };
    }
    case 'invoice.payment_failed': {
      const invoice = event.data.object as Stripe.Invoice;
      if (!invoice.customer) return null;
      return { match: { stripe_customer_id: invoice.customer as string }, patch: { subscription_status: 'past_due' } };
    }
    default:
      return null;
  }
}

export async function POST(request: Request) {
  const body = await request.text();
  const signature = request.headers.get('stripe-signature');

  if (!signature || !process.env.STRIPE_WEBHOOK_SECRET) {
    return NextResponse.json({ error: 'Missing signature' }, { status: 400 });
  }

  const stripe = getStripe();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET,
    );
  } catch {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  // The update and the idempotency mark in one transaction: a repeated event
  // changes nothing, and a failure leaves the event unmarked for Stripe's retry.
  const { deduplicated } = await dataForService().billing.processEvent('stripe', event.id, updateFor(event));
  return NextResponse.json(deduplicated ? { received: true, deduplicated: true } : { received: true });
}
