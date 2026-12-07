import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { dataForService } from '@/data';
import type { SubscriptionMatch, SubscriptionPatch } from '@/data/ports/billing';

function verifySignature(body: string, signature: string): boolean {
  const secret = process.env.LEMONSQUEEZY_WEBHOOK_SECRET;
  if (!secret) return false;
  const hmac = crypto.createHmac('sha256', secret).update(body).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(hmac), Buffer.from(signature));
}

/**
 * Map LemonSqueezy subscription status to our internal status.
 * Internal statuses: 'active' | 'past_due' | 'canceled' | 'free'
 */
function mapStatus(lsStatus: string): string {
  switch (lsStatus) {
    case 'active':
    case 'on_trial':
      return 'active';
    case 'past_due':
      return 'past_due';
    case 'cancelled':
    case 'expired':
      return 'canceled';
    default:
      return 'free';
  }
}

export async function POST(request: Request) {
  const body = await request.text();
  const signature = request.headers.get('x-signature');

  if (!signature || !verifySignature(body, signature)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const meta = payload.meta as Record<string, unknown> | undefined;
  const eventName = meta?.event_name as string | undefined;
  const eventId = meta?.webhook_id as string | undefined;

  if (!eventName || !eventId) {
    return NextResponse.json({ error: 'Missing event data' }, { status: 400 });
  }

  const data = payload.data as Record<string, unknown> | undefined;
  const attributes = data?.attributes as Record<string, unknown> | undefined;

  // Checked before the idempotency mark (it came after it): an event without
  // attributes was never processed, so the order changes no answer.
  if (!attributes) {
    return NextResponse.json({ error: 'Missing attributes' }, { status: 400 });
  }

  const customData = meta?.custom_data as Record<string, string> | undefined;
  const userId = customData?.user_id;
  const customerId = String(attributes.customer_id ?? '');
  const subscriptionId = String(data?.id ?? '');
  const lsStatus = String(attributes.status ?? '');

  const handledEvents = [
    'subscription_created',
    'subscription_updated',
    'subscription_cancelled',
    'subscription_expired',
    'subscription_payment_success',
    'subscription_payment_failed',
  ];

  let update: { match: SubscriptionMatch; patch: SubscriptionPatch } | null = null;
  if (handledEvents.includes(eventName)) {
    const patch: SubscriptionPatch = {
      subscription_status: eventName === 'subscription_payment_failed' ? 'past_due' : mapStatus(lsStatus),
    };
    if (customerId) patch.lemonsqueezy_customer_id = customerId;
    if (subscriptionId) patch.lemonsqueezy_subscription_id = subscriptionId;

    // Primary: match by user_id from custom data; fallback: by lemonsqueezy_customer_id.
    if (userId) update = { match: { user_id: userId }, patch };
    else if (customerId) update = { match: { lemonsqueezy_customer_id: customerId }, patch };
  }

  // The update and the idempotency mark in one transaction.
  const { deduplicated } = await dataForService().billing.processEvent('lemonsqueezy', eventId, update);
  return NextResponse.json(deduplicated ? { received: true, deduplicated: true } : { received: true });
}
