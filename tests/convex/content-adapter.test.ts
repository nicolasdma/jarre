/**
 * The content and translations adapters against the real functions: what a
 * route gets from `ctx.data.content` and the server from `data.translations`.
 * The transport hands each call to convex-test instead of HTTP.
 */

import { describe, expect, it } from 'vitest';
import { dataForService, dataForUser, isDataError } from '../../src/data';
import type { Transport } from '../../src/data/convex/client';
import { insertRow } from '../../convex/lib/rows';
import { harness, OWNER, SERVICE_KEY } from './harness';

async function setup() {
  process.env.JARRE_SERVICE_KEY = SERVICE_KEY;
  const h = await harness();
  await h.t.run(async (ctx) => {
    await insertRow(ctx, 'resources', { id: 'r1', title: 'Lesson', type: 'paper', phase: '1' });
    await insertRow(ctx, 'resources', { id: 'mine', title: 'Mine', type: 'paper', phase: '1', created_by: OWNER.id });
    await insertRow(ctx, 'resource_bodies', { resource_id: 'r1', interview: { ok: true } });
    await insertRow(ctx, 'concepts', { id: 'c1', name: 'Caching', slug: 'caching', canonical_definition: 'Keep', phase: '1' });
    await insertRow(ctx, 'resource_sections', {
      id: 's1',
      resource_id: 'r1',
      concept_id: 'c1',
      section_title: 'Uno',
      sort_order: 1,
      content_markdown: 'uno',
    });
    await insertRow(ctx, 'lesson_drills', { resource_id: 'r1', slug: 'd', title: 'D', text_en: 'd' });
  });
  const callers = { owner: h.owner, guest: h.guest, outsider: h.outsider } as const;
  const as = (token: string | null) => (token ? callers[token as keyof typeof callers] : h.anonymous);
  const transport: Transport = {
    query: (ref, args, token) => as(token).query(ref, args as never),
    mutation: (ref, args, token) => as(token).mutation(ref, args as never),
    action: (ref, args, token) => as(token).action(ref, args as never),
  };
  return transport;
}

describe('data.content on Convex', () => {
  it('reads a lesson, its version and the interview routes\' slices', async () => {
    const data = dataForUser('guest', await setup());
    const lesson = await data.content.lesson('r1');
    expect(lesson?.sections.map((s) => s.id)).toEqual(['s1']);
    expect(await data.content.lessonVersion('r1')).toBe(lesson?.version);
    expect(await data.content.interviewLesson('r1', { drills: true })).toEqual({
      interview: { ok: true },
      drills: [{ slug: 'd', title: 'D', text_en: 'd' }],
      sections: [],
    });
    expect(await data.content.recallDrill('r1', 'd')).toEqual({ interview: { ok: true }, drill: { title: 'D', text_en: 'd' } });
    expect(await data.content.resourcesWithDrills([])).toEqual([]);
    expect(await data.content.resourcesWithDrills(['r1', 'mine'])).toEqual(['r1']);
    expect(await data.content.conceptDefinitions(['c1'])).toEqual([{ id: 'c1', name: 'Caching', canonical_definition: 'Keep' }]);
    expect((await data.content.copilotCatalog(['1'])).map((r) => r.id)).toEqual(['r1']);
  });

  it('hides someone else\'s lesson and turns refusals into DataError', async () => {
    const transport = await setup();
    expect(await dataForUser('guest', transport).content.lesson('mine')).toBeNull();
    expect((await dataForUser('owner', transport).content.lesson('mine'))?.resource.title).toBe('Mine');
    const offList = await dataForUser('outsider', transport).content.lesson('r1').catch((e) => e);
    expect(isDataError(offList, 'forbidden')).toBe(true);
    const noSession = await dataForUser(null, transport).content.feed('r1').catch((e) => e);
    expect(isDataError(noSession, 'unauthenticated')).toBe(true);
  });

  it('a script reads the core curriculum with the service key', async () => {
    const data = dataForService(await setup());
    const curriculum = await data.content.coreCurriculumForService('ai');
    expect(curriculum.resources.map((r) => r.id)).toEqual(['r1']);
  });
});

describe('data.translations on Convex', () => {
  it('writes and reads the cache as the service, with and without a spend', async () => {
    const data = dataForService(await setup());
    await data.translations.putSection({
      section_id: 's1',
      language: 'en',
      section_title: 'One',
      content_markdown: 'one',
      content_hash: 'h',
    });
    await data.translations.putResource(
      { resource_id: 'r1', language: 'en', activate_data: { summary: 'S' }, content_hash: 'a' },
      { user_id: OWNER.id, category: 'translation-activate', tokens: 5 },
    );
    expect((await data.translations.getSections('r1', 'en')).translations).toHaveLength(1);
    expect(await data.translations.getResource('r1', 'en')).toEqual({ activate_data: { summary: 'S' }, content_hash: 'a' });
    expect(await data.translations.getQuizzes([], 'en')).toEqual([]);
  });
});
