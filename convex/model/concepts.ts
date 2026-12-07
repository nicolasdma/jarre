/**
 * Who reads a concept. A curriculum concept (`created_by` null) is everyone's;
 * one a course created is its user's (convex/tables/content.ts), because its
 * name and definition come from that user's content. Every read that lists
 * concepts to a user goes through `visibleConcepts`: two index ranges, never
 * the whole table.
 */

import type { Doc } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';

type ReadCtx = Pick<QueryCtx, 'db'>;

/** The most concepts one range reads. The curriculum holds about 700 today. */
export const MAX_CONCEPTS = 4000;

/** Whether the user may read this concept. */
export function canReadConcept(concept: Pick<Doc<'concepts'>, 'created_by'>, user_id: string): boolean {
  return concept.created_by === null || concept.created_by === user_id;
}

/**
 * The concepts the user may read: the curriculum's and the user's own, in
 * creation order (as `.collect()` on the table read them) or by name (as the
 * `by_name` index did).
 */
export async function visibleConcepts(
  ctx: ReadCtx,
  user_id: string,
  order: 'creation' | 'name',
): Promise<Doc<'concepts'>[]> {
  const range = (owner: string | null) =>
    ctx.db
      .query('concepts')
      .withIndex('by_owner_name', (q) => q.eq('created_by', owner))
      .take(MAX_CONCEPTS);
  const [base, own] = await Promise.all([range(null), range(user_id)]);
  const all = [...base, ...own];
  return order === 'name'
    ? all.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a._creationTime - b._creationTime))
    : all.sort((a, b) => a._creationTime - b._creationTime);
}
