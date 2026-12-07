/**
 * GET /api/concepts/definitions?ids=id1,id2,id3
 *
 * Returns concept names and canonical definitions for the given IDs.
 */

import { withAuth } from '@/lib/api/middleware';
import { badRequest, jsonOk } from '@/lib/api/errors';

/** As many ids as convex/content.ts conceptDefinitions reads in one call. */
const MAX_IDS = 500;

export const GET = withAuth(async (request, { data }) => {
  const { searchParams } = new URL(request.url);
  const idsParam = searchParams.get('ids');

  if (!idsParam) {
    throw badRequest('ids query parameter is required');
  }

  const ids = idsParam.split(',').filter(Boolean);
  if (ids.length === 0) {
    return jsonOk({ definitions: {} });
  }
  if (ids.length > MAX_IDS) {
    throw badRequest(`at most ${MAX_IDS} ids`);
  }

  const concepts = await data.content.conceptDefinitions(ids);

  const definitions: Record<string, string> = {};
  for (const c of concepts) {
    definitions[c.name] = c.canonical_definition || '';
  }

  return jsonOk({ definitions });
});
