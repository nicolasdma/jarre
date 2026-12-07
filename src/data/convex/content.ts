/**
 * The "content" adapter: implements the port by calling the functions of
 * convex/content.ts. Owned by front A (plan 5.3), which fills it.
 */

import type { ContentPort } from '../ports/content';
import type { AdapterContext } from './client';

export function contentAdapter(ctx: AdapterContext): ContentPort {
  void ctx;
  return {};
}
