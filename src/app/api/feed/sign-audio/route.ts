/**
 * POST /api/feed/sign-audio
 * Body: { resourceId, slugs: string[] }
 * Response: { urls: Record<slug, string | null> }
 *
 * Audio URLs for a batch of drills for the feed: null for a slug the lesson
 * does not have or a drill without audio. The page already gets the whole
 * lesson's audio on load (fetchPracticeDrills); this is the refresh for a
 * session that runs long. The URLs do not expire (plan 3.5) and stay the
 * same, so the browser cache works. Any signed-in, allow-listed user reads
 * them, as with practice (`files.drillAudioUrls`, convex/files.ts).
 *
 * Reads only. No writes, no model calls.
 */

import { z } from 'zod';
import { withAuth } from '@/lib/api/middleware';
import { badRequest, jsonOk } from '@/lib/api/errors';

const BodySchema = z.object({
  resourceId: z.string().min(1),
  slugs: z.array(z.string().min(1).max(200)).min(1).max(40),
});

export const POST = withAuth(async (request, { data }) => {
  const parsed = BodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw badRequest('resourceId and slugs are required');
  const { resourceId, slugs } = parsed.data;

  const urls = await data.files.drillAudioUrls(resourceId, slugs);
  const out: Record<string, string | null> = {};
  for (const slug of slugs) out[slug] = urls[slug] ?? null;
  return jsonOk({ urls: out });
});
