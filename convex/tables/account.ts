/**
 * Tables of the "account" domain (plan 1.1). Field names, ids and ISO dates are the
 * ones the Postgres rows had (plan 3.1.2): a nullable column is `nullable(T)`.
 * Every index names who reads through it.
 *
 * Shared file: closed in phase 0. A front that needs a field or an index asks
 * the orchestrator (plan 5.1).
 */

import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { nullable, studyPhase } from './validators';

export const userProfilesFields = {
  id: v.string(),
  display_name: nullable(v.string()),
  current_phase: studyPhase,
  total_evaluations: v.number(),
  streak_days: v.number(),
  last_active_at: nullable(v.string()),
  created_at: v.string(),
  updated_at: v.string(),
  language: v.string(),
  total_xp: v.number(),
  xp_level: v.number(),
  daily_xp_earned: v.number(),
  daily_xp_date: v.string(),
  daily_xp_target: v.number(),
  longest_streak: v.number(),
  stripe_customer_id: nullable(v.string()),
  subscription_status: v.string(),
  lemonsqueezy_customer_id: nullable(v.string()),
  lemonsqueezy_subscription_id: nullable(v.string()),
  // Lower-cased sign-in email: convex/users.ts adopts the profile by it on the first Google sign-in.
  email: nullable(v.string()),
};

export const tokenUsageFields = {
  id: v.string(),
  user_id: v.string(),
  category: v.string(),
  tokens: v.number(),
  created_at: v.string(),
};

export const processedStripeEventsFields = {
  event_id: v.string(),
  processed_at: v.string(),
};

export const processedLemonsqueezyEventsFields = {
  event_id: v.string(),
  processed_at: v.string(),
};
/** 3.6.6: tokens per user, UTC day and category, for the limits of src/lib/api/rate-limit.ts. */
export const usageDailyFields = {
  user_id: v.string(),
  // YYYY-MM-DD, UTC.
  day: v.string(),
  category: v.string(),
  tokens: v.number(),
};

export const accountTables = {
  user_profiles: defineTable(userProfilesFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // convex/users.ts (adopt the profile on the first Google sign-in)
    .index('by_email', ['email'])
    // src/app/api/webhooks/stripe
    .index('by_stripe_customer', ['stripe_customer_id'])
    // src/app/api/webhooks/lemonsqueezy
    .index('by_lemonsqueezy_customer', ['lemonsqueezy_customer_id']),
  token_usage: defineTable(tokenUsageFields)
    // The domain key (plan 3.3): the id every reference, URL and client state carries.
    .index('by_id_key', ['id'])
    // family F; src/app/api/user/token-usage, src/app/profile/page.tsx
    .index('by_user_created', ['user_id', 'created_at']),
  processed_stripe_events: defineTable(processedStripeEventsFields)
    // primary key; src/app/api/webhooks/stripe
    .index('by_event', ['event_id']),
  processed_lemonsqueezy_events: defineTable(processedLemonsqueezyEventsFields)
    // primary key; src/app/api/webhooks/lemonsqueezy
    .index('by_event', ['event_id']),
  usage_daily: defineTable(usageDailyFields)
    // src/lib/api/rate-limit.ts, src/app/profile/page.tsx (was a sum over token_usage)
    .index('by_user_day', ['user_id', 'day', 'category']),
};
