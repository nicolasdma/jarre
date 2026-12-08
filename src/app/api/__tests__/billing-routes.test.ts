/**
 * Front H's routes against a fake data layer (plan 6.1): the payment webhooks
 * verify their signature exactly as before and hand `billing.processEvent` the
 * update each event means; billing status, checkout, portal and the user
 * routes read and write through `data`. No backend, no network: the
 * signatures are made here with synthetic secrets.
 */

import crypto from 'node:crypto';
import Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataAccess } from '@/data';
import type { BillingProvider, SubscriptionMatch, SubscriptionPatch } from '@/data/ports/billing';
import { FAKE_USER, fakeData, fakeProfile } from '@/data/testing/fake';
import { FREE_VOICE_MINUTES } from '@/lib/constants';

const session = vi.hoisted(() => ({
  data: null as unknown as DataAccess,
  service: null as unknown as DataAccess,
}));

vi.mock('@/auth/session', () => ({
  getSession: async () => ({ user: FAKE_USER, forbidden: false, data: session.data }),
}));
vi.mock('@/data', async (actual) => ({
  ...(await actual<typeof import('@/data')>()),
  dataForService: () => session.service,
}));

const STRIPE_SECRET = 'whsec_test_0123456789abcdef';
const LEMON_SECRET = 'lemon-test-secret-0123456789';

type Processed = {
  provider: BillingProvider;
  event_id: string;
  update: { match: SubscriptionMatch; patch: SubscriptionPatch } | null;
};

/** A service data layer that remembers each processed event and dedups a repeat. */
function serviceData(): { data: DataAccess; processed: Processed[] } {
  const processed: Processed[] = [];
  const seen = new Set<string>();
  const data = fakeData({
    billing: {
      processEvent: async (provider, event_id, update) => {
        const key = `${provider}:${event_id}`;
        if (seen.has(key)) return { deduplicated: true };
        seen.add(key);
        processed.push({ provider, event_id, update });
        return { deduplicated: false };
      },
    },
  });
  return { data, processed };
}

beforeEach(() => {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_fake');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', STRIPE_SECRET);
  vi.stubEnv('LEMONSQUEEZY_WEBHOOK_SECRET', LEMON_SECRET);
  session.data = fakeData();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const { POST: stripeWebhook } = await import('../webhooks/stripe/route');
const { POST: lemonWebhook } = await import('../webhooks/lemonsqueezy/route');
const { GET: billingStatus } = await import('../billing/status/route');
const { POST: language } = await import('../user/language/route');
const { GET: tokenUsage } = await import('../user/token-usage/route');

function stripeRequest(event: object, secret = STRIPE_SECRET): Request {
  const payload = JSON.stringify(event);
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret });
  return new Request('http://test/api/webhooks/stripe', {
    method: 'POST',
    body: payload,
    headers: { 'stripe-signature': signature },
  });
}

function stripeEvent(id: string, type: string, object: object) {
  return { id, object: 'event', type, api_version: '2026-02-25.clover', data: { object } };
}

describe('POST /api/webhooks/stripe', () => {
  it('refuses a missing signature and a signature made with another secret', async () => {
    session.service = serviceData().data;
    const unsigned = new Request('http://test/api/webhooks/stripe', { method: 'POST', body: '{}' });
    expect((await stripeWebhook(unsigned)).status).toBe(400);
    const forged = await stripeWebhook(stripeRequest(stripeEvent('evt_x', 'invoice.payment_failed', { customer: 'c' }), 'whsec_wrong'));
    expect(forged.status).toBe(400);
    expect(await forged.json()).toEqual({ error: 'Invalid signature' });
  });

  it('maps each handled event to its update, and a repeat is deduplicated', async () => {
    const { data, processed } = serviceData();
    session.service = data;
    const checkout = stripeEvent('evt_1', 'checkout.session.completed', {
      object: 'checkout.session',
      customer: 'cus_1',
      metadata: { user_id: FAKE_USER.id },
    });
    expect(await (await stripeWebhook(stripeRequest(checkout))).json()).toEqual({ received: true });
    expect(await (await stripeWebhook(stripeRequest(checkout))).json()).toEqual({ received: true, deduplicated: true });
    await stripeWebhook(stripeRequest(stripeEvent('evt_2', 'checkout.session.completed', { customer: 'cus_2', metadata: {} })));
    await stripeWebhook(stripeRequest(stripeEvent('evt_3', 'customer.subscription.updated', { customer: 'cus_1', status: 'trialing' })));
    await stripeWebhook(stripeRequest(stripeEvent('evt_4', 'customer.subscription.updated', { customer: 'cus_1', status: 'unpaid' })));
    await stripeWebhook(stripeRequest(stripeEvent('evt_5', 'customer.subscription.updated', { customer: 'cus_1', status: 'incomplete' })));
    await stripeWebhook(stripeRequest(stripeEvent('evt_6', 'customer.subscription.deleted', { customer: 'cus_1' })));
    await stripeWebhook(stripeRequest(stripeEvent('evt_7', 'invoice.payment_failed', { customer: 'cus_1' })));
    await stripeWebhook(stripeRequest(stripeEvent('evt_8', 'invoice.paid', { customer: 'cus_1' })));
    expect(processed.map((p) => [p.event_id, p.update])).toEqual([
      ['evt_1', { match: { user_id: FAKE_USER.id }, patch: { stripe_customer_id: 'cus_1', subscription_status: 'active' } }],
      ['evt_2', { match: { stripe_customer_id: 'cus_2' }, patch: { subscription_status: 'active' } }],
      ['evt_3', { match: { stripe_customer_id: 'cus_1' }, patch: { subscription_status: 'active' } }],
      ['evt_4', { match: { stripe_customer_id: 'cus_1' }, patch: { subscription_status: 'canceled' } }],
      ['evt_5', { match: { stripe_customer_id: 'cus_1' }, patch: { subscription_status: 'free' } }],
      ['evt_6', { match: { stripe_customer_id: 'cus_1' }, patch: { subscription_status: 'canceled' } }],
      ['evt_7', { match: { stripe_customer_id: 'cus_1' }, patch: { subscription_status: 'past_due' } }],
      ['evt_8', null],
    ]);
    expect(processed.every((p) => p.provider === 'stripe')).toBe(true);
  });
});

function lemonRequest(payload: object, secret = LEMON_SECRET): Request {
  const body = JSON.stringify(payload);
  const signature = crypto.createHmac('sha256', secret).update(body).digest('hex');
  return new Request('http://test/api/webhooks/lemonsqueezy', { method: 'POST', body, headers: { 'x-signature': signature } });
}

function lemonEvent(webhookId: string, eventName: string, attributes: object, custom?: object) {
  return {
    meta: { event_name: eventName, webhook_id: webhookId, ...(custom ? { custom_data: custom } : {}) },
    data: { id: 'sub_9', attributes },
  };
}

describe('POST /api/webhooks/lemonsqueezy', () => {
  it('refuses a missing or forged signature, bad JSON and missing event data', async () => {
    session.service = serviceData().data;
    const unsigned = new Request('http://test/api/webhooks/lemonsqueezy', { method: 'POST', body: '{}' });
    expect((await lemonWebhook(unsigned)).status).toBe(400);
    const forged = await lemonWebhook(lemonRequest(lemonEvent('w', 'subscription_created', {}), 'another-secret'));
    expect(forged.status).toBe(400);
    const body = 'not json';
    const signature = crypto.createHmac('sha256', LEMON_SECRET).update(body).digest('hex');
    const badJson = new Request('http://test/x', { method: 'POST', body, headers: { 'x-signature': signature } });
    expect(await (await lemonWebhook(badJson)).json()).toEqual({ error: 'Invalid JSON' });
    expect((await lemonWebhook(lemonRequest({ meta: {} }))).status).toBe(400);
    expect((await lemonWebhook(lemonRequest({ meta: { event_name: 'x', webhook_id: 'w' } }))).status).toBe(400);
  });

  it('keys an event on its signed body, not on webhook_id: one webhook\'s events are all processed, a retry is not', async () => {
    const { data, processed } = serviceData();
    session.service = data;
    // Every event a configured webhook sends carries its webhook_id.
    const created = lemonEvent('same-webhook', 'subscription_created', { customer_id: 77, status: 'active' }, { user_id: FAKE_USER.id });
    const cancelled = lemonEvent('same-webhook', 'subscription_cancelled', { customer_id: 77, status: 'cancelled' }, { user_id: FAKE_USER.id });
    expect(await (await lemonWebhook(lemonRequest(created))).json()).toEqual({ received: true });
    expect(await (await lemonWebhook(lemonRequest(cancelled))).json()).toEqual({ received: true });
    // The retry of an event resends it as it was.
    expect(await (await lemonWebhook(lemonRequest(cancelled))).json()).toEqual({ received: true, deduplicated: true });
    expect(processed.map((p) => p.update?.patch.subscription_status)).toEqual(['active', 'canceled']);
    expect(new Set(processed.map((p) => p.event_id)).size).toBe(2);
    expect(processed.every((p) => /^body-sha256:[0-9a-f]{64}$/.test(p.event_id))).toBe(true);
  });

  it('maps events by user id or customer id, and a repeat is deduplicated', async () => {
    const { data, processed } = serviceData();
    session.service = data;
    const created = lemonEvent('w1', 'subscription_created', { customer_id: 77, status: 'on_trial' }, { user_id: FAKE_USER.id });
    expect(await (await lemonWebhook(lemonRequest(created))).json()).toEqual({ received: true });
    expect(await (await lemonWebhook(lemonRequest(created))).json()).toEqual({ received: true, deduplicated: true });
    await lemonWebhook(lemonRequest(lemonEvent('w2', 'subscription_payment_failed', { customer_id: 77, status: 'active' })));
    await lemonWebhook(lemonRequest(lemonEvent('w3', 'subscription_expired', { status: 'expired' })));
    await lemonWebhook(lemonRequest(lemonEvent('w4', 'order_created', { customer_id: 77 })));
    expect(processed.map((p, i) => [`w${i + 1}`, p.update])).toEqual([
      [
        'w1',
        {
          match: { user_id: FAKE_USER.id },
          patch: { subscription_status: 'active', lemonsqueezy_customer_id: '77', lemonsqueezy_subscription_id: 'sub_9' },
        },
      ],
      [
        'w2',
        {
          match: { lemonsqueezy_customer_id: '77' },
          patch: { subscription_status: 'past_due', lemonsqueezy_customer_id: '77', lemonsqueezy_subscription_id: 'sub_9' },
        },
      ],
      // No user and no customer: nothing to match, the event is still marked.
      ['w3', null],
      ['w4', null],
    ]);
    expect(processed.every((p) => p.provider === 'lemonsqueezy')).toBe(true);
  });
});

describe('GET /api/billing/status', () => {
  it('gives the free tier its voice minutes from this month\'s usage', async () => {
    session.data = fakeData({ usage: { month: async () => ({ subscription_status: 'free', tokens: 10, voice_seconds: 754 }) } });
    expect(await (await billingStatus(new Request('http://test/api/billing/status'))).json()).toEqual({
      status: 'free',
      isActive: false,
      voiceMinutesUsed: 12.6,
      voiceMinutesLimit: FREE_VOICE_MINUTES,
    });
  });

  it('gives a paid plan no voice limit', async () => {
    session.data = fakeData({ usage: { month: async () => ({ subscription_status: 'active', tokens: 0, voice_seconds: 9999 }) } });
    const body = await (await billingStatus(new Request('http://test/api/billing/status'))).json();
    // Infinity serializes as null, as it always did.
    expect(body).toEqual({ status: 'active', isActive: true, voiceMinutesUsed: 0, voiceMinutesLimit: null });
  });
});

describe('POST /api/billing/checkout and portal (Stripe)', () => {
  it('creates the Stripe customer once, links it as the server, and refuses a portal without one', async () => {
    vi.stubEnv('STRIPE_PRICE_ID', 'price_1');
    vi.resetModules();
    vi.doMock('@/lib/config', async (actual) => ({ ...(await actual<typeof import('@/lib/config')>()), BILLING_PROVIDER: 'stripe' }));
    const created: string[] = [];
    vi.doMock('@/lib/billing/stripe', () => ({
      getStripe: () => ({
        customers: { create: async () => (created.push('cus_new'), { id: 'cus_new' }) },
        checkout: { sessions: { create: async (args: { customer: string }) => ({ url: `https://pay/${args.customer}` }) } },
        billingPortal: { sessions: { create: async (args: { customer: string }) => ({ url: `https://portal/${args.customer}` }) } },
      }),
    }));
    const { POST: checkout } = await import('../billing/checkout/route');
    const { POST: portal } = await import('../billing/portal/route');

    let customer: string | null = null;
    const linked: [string, string][] = [];
    session.data = fakeData({
      billing: {
        customer: async () => ({
          subscription_status: 'free',
          stripe_customer_id: customer,
          lemonsqueezy_customer_id: null,
          lemonsqueezy_subscription_id: null,
        }),
        linkStripeCustomer: async (user_id, customer_id) => {
          linked.push([user_id, customer_id]);
          customer = customer_id;
        },
      },
    });

    const request = () => new Request('http://test/api/billing/portal', { method: 'POST', headers: { origin: 'http://app' } });
    const noAccount = await portal(request());
    expect([noAccount.status, (await noAccount.json()).error]).toEqual([404, 'No billing account found']);

    expect(await (await checkout(request())).json()).toEqual({ url: 'https://pay/cus_new' });
    expect(await (await checkout(request())).json()).toEqual({ url: 'https://pay/cus_new' });
    expect(created).toEqual(['cus_new']);
    expect(linked).toEqual([[FAKE_USER.id, 'cus_new']]);
    expect(await (await portal(request())).json()).toEqual({ url: 'https://portal/cus_new' });
    vi.doUnmock('@/lib/config');
    vi.doUnmock('@/lib/billing/stripe');
  });
});

describe('POST /api/user/language', () => {
  it('sets the language through the account and refuses an unknown one', async () => {
    const data = fakeData({}, fakeProfile({ language: 'es' }));
    session.data = data;
    const post = (body: unknown) => language(new Request('http://test/api/user/language', { method: 'POST', body: JSON.stringify(body) }));
    expect((await post({ language: 'fr' })).status).toBe(400);
    expect(await (await post({ language: 'en' })).json()).toEqual({ success: true, language: 'en' });
    expect((await data.account.profile()).language).toBe('en');
  });
});

describe('GET /api/user/token-usage', () => {
  it('reports the totals and the last 30 days from the history', async () => {
    const asked: string[] = [];
    session.data = fakeData({
      usage: {
        tokenHistory: async (since) => {
          asked.push(since);
          return { total: 900, byCategory: { tutor: 900 }, sinceTotal: 120 };
        },
      },
    });
    const response = await tokenUsage(new Request('http://test/api/user/token-usage'));
    expect(await response.json()).toEqual({ total: 900, byCategory: { tutor: 900 }, last30Days: 120 });
    const days = (Date.now() - Date.parse(asked[0])) / (24 * 60 * 60 * 1000);
    expect(Math.round(days)).toBe(30);
  });
});
