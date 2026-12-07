/**
 * The "translations" adapter: implements the port by calling the functions of
 * convex/translations.ts. Owned by front A (plan 5.3), which fills it.
 */

import type { TranslationsPort } from '../ports/translations';
import type { AdapterContext } from './client';

export function translationsAdapter(ctx: AdapterContext): TranslationsPort {
  void ctx;
  return {};
}
