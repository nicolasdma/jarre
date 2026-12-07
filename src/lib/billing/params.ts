/**
 * What checkout and portal receive, the same for both providers. `data` is
 * the signed-in user's DataAccess (`ctx.data`): the user's own billing
 * columns are read through it, and what Stripe creates is written back as the
 * server (`data.billing.linkStripeCustomer`).
 */

import type { DataAccess } from '@/data';

export interface CheckoutParams {
  userId: string;
  userEmail: string;
  origin: string;
  data: Pick<DataAccess, 'billing'>;
}

export interface PortalParams {
  userId: string;
  origin: string;
  data: Pick<DataAccess, 'billing'>;
}
