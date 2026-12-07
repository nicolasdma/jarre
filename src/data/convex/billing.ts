/**
 * The "billing" adapter: implements the port by calling the functions of
 * convex/billing.ts. Owned by front H (plan 5.3), which fills it.
 */

import type { BillingPort } from '../ports/billing';
import type { AdapterContext } from './client';

export function billingAdapter(ctx: AdapterContext): BillingPort {
  void ctx;
  return {};
}
