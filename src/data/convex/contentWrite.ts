/**
 * The "contentWrite" adapter: implements the port by calling the functions of
 * convex/contentWrite.ts. Owned by front B (plan 5.3), which fills it.
 */

import type { ContentWritePort } from '../ports/contentWrite';
import type { AdapterContext } from './client';

export function contentWriteAdapter(ctx: AdapterContext): ContentWritePort {
  void ctx;
  return {};
}
