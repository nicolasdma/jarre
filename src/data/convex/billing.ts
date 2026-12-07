/**
 * The "billing" adapter: implements the port by calling convex/billing.ts.
 * The user's own plan runs as the user; what the server writes after Stripe
 * or a verified webhook runs as the server.
 */

import { api } from '../../../convex/_generated/api';
import type { BillingPort } from '../ports/billing';
import type { AdapterContext } from './client';

export function billingAdapter({ user, service }: AdapterContext): BillingPort {
  return {
    customer: () => user.query(api.billing.customer, {}),
    linkStripeCustomer: async (user_id, customer_id) => {
      await service.mutation(api.billing.linkStripeCustomer, { user_id, customer_id });
    },
    processEvent: (provider, event_id, update) =>
      service.mutation(api.billing.processEvent, { provider, event_id, update }),
  };
}
