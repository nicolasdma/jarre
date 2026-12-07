/**
 * The "files" domain (convex/files.ts) and its adapter (src/data/convex/files.ts):
 * lesson audio in file storage. Map rows: `lesson_audio` and `storage.objects`
 * (docs/plan/2026-12-07-mapa-rls.md).
 *
 * The upload goes through the adapter with `fetch` stubbed: a POST to the
 * upload URL stores the bytes in convex-test's storage, as Convex does.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import { insertRow } from '../../convex/lib/rows';
import { dataForService, dataForUser } from '../../src/data';
import type { Transport } from '../../src/data/convex/client';
import { errorCode, harness, service, SERVICE_KEY, wrongService } from './harness';

type H = Awaited<ReturnType<typeof harness>>;

const RESOURCE = 'files-test-lesson';
const audioBytes = (text: string) => new TextEncoder().encode(text);

function transportFor(h: H): Transport {
  const callers = { owner: h.owner, guest: h.guest, outsider: h.outsider } as const;
  const as = (token: string | null) => (token ? callers[token as keyof typeof callers] : h.anonymous);
  return {
    query: (ref, args, token) => as(token).query(ref, args as never),
    mutation: (ref, args, token) => as(token).mutation(ref, args as never),
    action: (ref, args, token) => as(token).action(ref, args as never),
  };
}

/** fetch as Convex answers an upload URL: store the body, return its id. Counts the uploads. */
function stubUploads(h: H) {
  const posted: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    posted.push(String(url));
    const body = new Uint8Array(init.body as Uint8Array);
    const storageId = await h.t.run((ctx) => ctx.storage.store(new Blob([body], { type: 'audio/mp4' })));
    return new Response(JSON.stringify({ storageId }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  return posted;
}

async function setup() {
  const h = await harness();
  process.env.JARRE_SERVICE_KEY = SERVICE_KEY;
  const transport = transportFor(h);
  return { h, posted: stubUploads(h), script: dataForService(transport), as: (token: string) => dataForUser(token, transport) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const blobCount = (h: H) => h.t.run(async (ctx) => (await ctx.db.system.query('_storage').collect()).length);

describe('files: who reads and who writes (lesson_audio, family C)', () => {
  it('reading audio needs a session and the allow-list; any allowed user reads', async () => {
    const h = await harness();
    const args = { paths: [`${RESOURCE}/a.m4a`] };
    expect(await errorCode(h.anonymous.query(api.files.audioUrls, args))).toBe('unauthenticated');
    expect(await errorCode(h.outsider.query(api.files.audioUrls, args))).toBe('forbidden');
    expect(await h.guest.query(api.files.audioUrls, args)).toEqual([]);
    expect(await h.owner.query(api.files.audioUrls, args)).toEqual([]);
    const drills = { resource_id: RESOURCE, slugs: ['a'] };
    expect(await errorCode(h.anonymous.query(api.files.drillAudio, drills))).toBe('unauthenticated');
    expect(await errorCode(h.outsider.query(api.files.drillAudio, drills))).toBe('forbidden');
    expect(await h.guest.query(api.files.drillAudio, drills)).toEqual([{ slug: 'a', url: null }]);
  });

  it('only the service key writes: a user, the wrong key and no key are refused', async () => {
    const h = await harness();
    const announced = { path: `${RESOURCE}/a.m4a`, sha256: 'a'.repeat(64), bytes: 3, content_type: 'audio/mp4' };
    expect(await errorCode(h.owner.mutation(api.files.beginAudioUpload, { ...announced, ...wrongService }))).toBe('forbidden');
    expect(await errorCode(h.anonymous.mutation(api.files.beginAudioUpload, { ...announced, ...wrongService }))).toBe('forbidden');
    expect(await errorCode(h.owner.mutation(api.files.beginAudioUpload, announced as never))).toMatch(/^threw: /);
    expect((await h.t.mutation(api.files.beginAudioUpload, { ...announced, ...service })).kind).toBe('upload');
  });

  it('a blob that is not the one announced is refused, and no path points at it', async () => {
    const h = await harness();
    const storage_id = await h.t.run((ctx) => ctx.storage.store(new Blob([audioBytes('real bytes')])));
    const call = h.t.mutation(api.files.registerAudio, {
      ...service, path: `${RESOURCE}/a.m4a`, storage_id, sha256: 'b'.repeat(64), bytes: 10, content_type: 'audio/mp4',
    });
    expect(await errorCode(call)).toBe('invalid');
    expect(await h.t.run((ctx) => ctx.db.query('lesson_audio').collect())).toEqual([]);
  });
});

describe('data.files on Convex', () => {
  it('uploads once, and the same bytes again are not sent', async () => {
    const { posted, script, as } = await setup();
    const upload = { path: `${RESOURCE}/a.m4a`, bytes: audioBytes('take one'), content_type: 'audio/mp4' };
    expect(await script.files.uploadAudio(upload)).toBe('uploaded');
    expect(await script.files.uploadAudio(upload)).toBe('unchanged');
    expect(posted).toHaveLength(1);

    const urls = await as('guest').files.audioUrls([upload.path, `${RESOURCE}/missing.m4a`]);
    expect([...urls.keys()]).toEqual([upload.path]);
    expect(urls.get(upload.path)).toMatch(/^https:\/\//);
  });

  it('the same bytes under another path reuse the stored blob', async () => {
    const { h, posted, script } = await setup();
    const bytes = audioBytes('shared take');
    await script.files.uploadAudio({ path: `${RESOURCE}/a.m4a`, bytes, content_type: 'audio/mp4' });
    expect(await script.files.uploadAudio({ path: `other-lesson/a.m4a`, bytes, content_type: 'audio/mp4' })).toBe('reused');
    expect(posted).toHaveLength(1);
    expect(await blobCount(h)).toBe(1);
  });

  it('new bytes for a path replace its blob, and the old one is deleted when nothing else uses it', async () => {
    const { h, script, as } = await setup();
    const path = `${RESOURCE}/a.m4a`;
    await script.files.uploadAudio({ path, bytes: audioBytes('take one'), content_type: 'audio/mp4' });
    const before = (await as('owner').files.audioUrls([path])).get(path);
    expect(await script.files.uploadAudio({ path, bytes: audioBytes('take two'), content_type: 'audio/mp4' })).toBe('uploaded');
    expect((await as('owner').files.audioUrls([path])).get(path)).not.toBe(before);
    expect(await blobCount(h)).toBe(1);
    expect(await h.t.run((ctx) => ctx.db.query('lesson_audio').collect())).toHaveLength(1);
  });

  it('drill audio URLs by slug: null for a drill without audio or not in the lesson', async () => {
    const { h, script, as } = await setup();
    await script.files.uploadAudio({ path: `${RESOURCE}/with.m4a`, bytes: audioBytes('x'), content_type: 'audio/mp4' });
    await h.t.run(async (ctx) => {
      await insertRow(ctx, 'resources', { id: RESOURCE, title: 'T', type: 'article', phase: '1' });
      for (const [slug, audio_path] of [['with', `${RESOURCE}/with.m4a`], ['without', null]] as const) {
        await insertRow(ctx, 'lesson_drills', { resource_id: RESOURCE, slug, priority: 1, title: slug, text_en: 'Hi.', audio_path });
      }
    });
    const urls = await as('guest').files.drillAudioUrls(RESOURCE, ['with', 'without', 'nope']);
    expect(urls.with).toMatch(/^https:\/\//);
    expect(urls.without).toBeNull();
    expect(urls.nope ?? null).toBeNull();
  });
});
