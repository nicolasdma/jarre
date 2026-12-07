/**
 * The "notes" adapter: implements the port by calling the functions of
 * convex/notes.ts. Owned by front G (plan 5.3), which fills it.
 */

import type { NotesPort } from '../ports/notes';
import type { AdapterContext } from './client';

export function notesAdapter(ctx: AdapterContext): NotesPort {
  void ctx;
  return {};
}
