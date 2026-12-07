/**
 * The "screens" adapter: implements the port by calling the functions of
 * convex/screens.ts. Owned by front H (plan 5.3), which fills it.
 */

import type { ScreensPort } from '../ports/screens';
import type { AdapterContext } from './client';

export function screensAdapter(ctx: AdapterContext): ScreensPort {
  void ctx;
  return {};
}
