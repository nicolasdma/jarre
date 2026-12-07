/**
 * The "files" adapter: implements the port by calling the functions of
 * convex/files.ts. Owned by front B (plan 5.3), which fills it.
 */

import type { FilesPort } from '../ports/files';
import type { AdapterContext } from './client';

export function filesAdapter(ctx: AdapterContext): FilesPort {
  void ctx;
  return {};
}
