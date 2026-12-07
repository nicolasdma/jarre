/**
 * POST /api/feed/sign-audio on a fake DataAccess: the response is the one the
 * Supabase version gave for the same stored drills and audio
 * (tests/fixtures/routes/feed-sign-audio.json, recorded from that version).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from '../../../../../../tests/fixtures/routes/feed-sign-audio.json';
import type { DataAccess } from '@/data';
import { FAKE_USER, fakeData } from '@/data/testing/fake';

const session: { data: DataAccess; user: { id: string; email: string | null } | null } = {
  data: fakeData(),
  user: FAKE_USER,
};

vi.mock('@/auth/session', () => ({
  getSession: async () => ({ ...session, forbidden: false, supabase: {} }),
}));

const { POST } = await import('../route');

function post(body: unknown) {
  return POST(new Request('http://localhost/api/feed/sign-audio', { method: 'POST', body: JSON.stringify(body) }));
}

/** The port answers from the fixture's stored drills and audio, as convex/files.ts drillAudio does. */
function storedDrillAudio(resource_id: string, slugs: string[]): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  if (resource_id !== fixture.request.resourceId) return out;
  const audio = fixture.stored.audio as Record<string, string>;
  for (const slug of slugs) {
    const drill = fixture.stored.drills.find((d) => d.slug === slug);
    out[slug] = drill?.audio_path ? audio[drill.audio_path] ?? null : null;
  }
  return out;
}

describe('POST /api/feed/sign-audio', () => {
  const calls: { resource_id: string; slugs: string[] }[] = [];

  beforeEach(() => {
    calls.length = 0;
    session.user = FAKE_USER;
    session.data = fakeData({
      files: {
        drillAudioUrls: async (resource_id, slugs) => {
          calls.push({ resource_id, slugs });
          return storedDrillAudio(resource_id, slugs);
        },
      },
    });
  });

  it('answers what the Supabase version answered', async () => {
    const response = await post(fixture.request);
    expect(response.status).toBe(fixture.response.status);
    expect(await response.json()).toEqual(fixture.response.body);
    expect(calls).toEqual([{ resource_id: 'les', slugs: ['a', 'b', 'c'] }]);
  });

  it('refuses a body without slugs, as before, without asking the data layer', async () => {
    const response = await post(fixture.badRequest.request);
    expect(response.status).toBe(fixture.badRequest.status);
    expect(await response.json()).toEqual(fixture.badRequest.body);
    expect(calls).toEqual([]);
  });

  it('a slug the port leaves out is null', async () => {
    session.data = fakeData({ files: { drillAudioUrls: async () => ({}) } });
    const response = await post({ resourceId: 'les', slugs: ['a'] });
    expect(await response.json()).toEqual({ urls: { a: null } });
  });

  it('without a session the data layer is never asked', async () => {
    session.user = null;
    const response = await post(fixture.request);
    expect(response.status).toBe(401);
    expect(calls).toEqual([]);
  });
});
