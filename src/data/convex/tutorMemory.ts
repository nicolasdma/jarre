/**
 * The "tutorMemory" adapter: implements the port by calling the functions of
 * convex/tutorMemory.ts. Owned by front E (plan 5.3), which fills it.
 */

import type { TutorMemoryPort } from '../ports/tutorMemory';
import type { AdapterContext } from './client';

export function tutorMemoryAdapter(ctx: AdapterContext): TutorMemoryPort {
  void ctx;
  return {};
}
