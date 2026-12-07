/**
 * The "screens" adapter: implements the port by calling convex/screens.ts.
 */

import { api } from '../../../convex/_generated/api';
import type { ScreensPort } from '../ports/screens';
import type { AdapterContext } from './client';

export function screensAdapter({ user }: AdapterContext): ScreensPort {
  return {
    library: (track, usageMonth) => user.query(api.screens.library, { track, month: usageMonth }),
    miSistema: () => user.query(api.screens.miSistema, {}),
  };
}
