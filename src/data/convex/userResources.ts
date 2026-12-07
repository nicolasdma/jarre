/**
 * The "userResources" adapter: implements the port by calling the functions of
 * convex/userResources.ts. Owned by front F (plan 5.3), which fills it.
 */

import type { UserResourcesPort } from '../ports/userResources';
import type { AdapterContext } from './client';

export function userResourcesAdapter(ctx: AdapterContext): UserResourcesPort {
  void ctx;
  return {};
}
