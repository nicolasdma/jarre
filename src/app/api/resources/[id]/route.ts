/**
 * GET /api/resources/[id]
 *
 * Returns a user resource with its concept links and curriculum concept details.
 */

import { withAuth } from '@/lib/api/middleware';
import { notFound, jsonOk } from '@/lib/api/errors';
import { createLogger } from '@/lib/logger';

const log = createLogger('UserResource');

export const GET = withAuth<{ id: string }>(async (_request, { data, params }) => {
  const { id } = params;

  // The resource (with its text), its concept links and the user's level of each
  const detail = await data.userResources.detail(id, { withBody: true });
  if (!detail) {
    throw notFound('Resource not found');
  }

  return jsonOk({
    resource: { ...detail.resource, raw_content: detail.raw_content },
    links: detail.links.map(({ link, concept, level }) => ({
      ...link,
      concept: concept ? { id: concept.id, name: concept.name, definition: concept.canonical_definition } : null,
      conceptName: concept?.name || 'Unknown',
      conceptDefinition: concept?.canonical_definition || '',
      masteryLevel: parseInt(level ?? '0') || 0,
    })),
  });
});

export const DELETE = withAuth<{ id: string }>(async (_request, { data, params }) => {
  const { id } = params;

  try {
    await data.userResources.remove(id);
  } catch (error) {
    log.error('Failed to delete resource:', (error as Error).message);
    throw new Error('Failed to delete resource');
  }

  return jsonOk({ ok: true });
});
