/**
 * The "notes" domain on convex-test (plan 6.1, front G): every RLS policy of
 * section_annotations and resource_notes (family A, docs/plan/2026-12-07-mapa-rls.md)
 * refuses no session, an account off the allow-list and someone else's row;
 * the three saves of resource_notes keep each other's column; the study page
 * applies family D to the resource. The last block runs the adapter
 * (`data.notes`) against the same functions.
 */

import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { insertRow } from '../../convex/lib/rows';
import { dataForUser, isDataError } from '../../src/data';
import type { Transport } from '../../src/data/convex/client';
import { errorCode, GUEST, harness, OWNER } from './harness';

const SECTION = '33333333-3333-4333-8333-333333333333';

async function setup() {
  const h = await harness();
  await h.t.run(async (ctx) => {
    await insertRow(ctx, 'resources', { id: 'r1', title: 'Base', type: 'paper', phase: '1', url: 'https://x', start_page: 2, end_page: 9 });
    await insertRow(ctx, 'resources', { id: 'guest-own', title: 'Guest', type: 'paper', phase: '1', created_by: GUEST.id });
    await insertRow(ctx, 'resource_sections', {
      id: SECTION,
      resource_id: 'r1',
      concept_id: 'c1',
      section_title: 'Uno',
      sort_order: 1,
      content_markdown: 'uno',
    });
  });
  return h;
}

const highlight = { section_id: SECTION, selected_text: 'cache', prefix: 'a ', suffix: ' b', segment_index: 2, note: null };

describe('section_annotations', () => {
  it('creates for the caller and lists only the caller\'s, oldest first', async () => {
    const { owner, guest } = await setup();
    const first = await owner.mutation(api.notes.createAnnotation, highlight);
    const second = await owner.mutation(api.notes.createAnnotation, { ...highlight, selected_text: '', note: 'free' });
    await guest.mutation(api.notes.createAnnotation, { ...highlight, note: 'guest' });

    expect(first.user_id).toBe(OWNER.id);
    expect(first).not.toHaveProperty('_id');
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/);
    const mine = await owner.query(api.notes.annotations, { section_id: SECTION });
    expect(mine.map((a) => a.id)).toEqual([first.id, second.id]);
    expect(mine[1].note).toBe('free');
    expect((await guest.query(api.notes.annotations, { section_id: SECTION })).map((a) => a.note)).toEqual(['guest']);
  });

  it('refuses a section that does not exist (the foreign key)', async () => {
    const { owner } = await setup();
    expect(await errorCode(owner.mutation(api.notes.createAnnotation, { ...highlight, section_id: 'nope' }))).toBe('not_found');
  });

  it('updates the note of an own annotation and touches updated_at', async () => {
    const { owner } = await setup();
    const created = await owner.mutation(api.notes.createAnnotation, highlight);
    const updated = await owner.mutation(api.notes.updateAnnotation, { annotation_id: created.id, note: 'later' });
    expect(updated.note).toBe('later');
    expect(updated.updated_at >= created.updated_at).toBe(true);
    expect(updated.created_at).toBe(created.created_at);
  });

  it('deletes an own annotation', async () => {
    const { owner } = await setup();
    const created = await owner.mutation(api.notes.createAnnotation, highlight);
    await owner.mutation(api.notes.removeAnnotation, { annotation_id: created.id });
    expect(await owner.query(api.notes.annotations, { section_id: SECTION })).toEqual([]);
  });

  it('the four operations on someone else\'s annotation fail and leave it as it was', async () => {
    const { owner, guest } = await setup();
    const theirs = await owner.mutation(api.notes.createAnnotation, { ...highlight, note: 'owner' });

    // SELECT: the guest's read by user_id never sees it.
    expect(await guest.query(api.notes.annotations, { section_id: SECTION })).toEqual([]);
    // UPDATE and DELETE: someone else's row does not exist.
    expect(await errorCode(guest.mutation(api.notes.updateAnnotation, { annotation_id: theirs.id, note: 'x' }))).toBe('not_found');
    expect(await errorCode(guest.mutation(api.notes.removeAnnotation, { annotation_id: theirs.id }))).toBe('not_found');
    // INSERT: user_id comes from the session; the arguments cannot name another user.
    const forged = { ...highlight, user_id: OWNER.id } as typeof highlight;
    expect(await errorCode(guest.mutation(api.notes.createAnnotation, forged))).toMatch(/^threw: .*user_id/);

    expect(await owner.query(api.notes.annotations, { section_id: SECTION })).toEqual([theirs]);
  });

  it('refuses no session and an account off the allow-list', async () => {
    const { anonymous, outsider, owner } = await setup();
    const created = await owner.mutation(api.notes.createAnnotation, highlight);
    for (const caller of [anonymous, outsider]) {
      const expected = caller === anonymous ? 'unauthenticated' : 'forbidden';
      expect(await errorCode(caller.query(api.notes.annotations, { section_id: SECTION }))).toBe(expected);
      expect(await errorCode(caller.mutation(api.notes.createAnnotation, highlight))).toBe(expected);
      expect(await errorCode(caller.mutation(api.notes.updateAnnotation, { annotation_id: created.id, note: 'x' }))).toBe(expected);
      expect(await errorCode(caller.mutation(api.notes.removeAnnotation, { annotation_id: created.id }))).toBe(expected);
    }
  });
});

const SECTIONS = [{ id: 's', title: 'T', order: 0, subsections: [{ id: 'ss', title: 'Sub', order: 0, content: 'hi' }] }];
const CANVAS = { store: { 'shape:a': { id: 'shape:a', x: 1 } }, schema: { schemaVersion: 2 } };

async function storedNotes(h: Awaited<ReturnType<typeof setup>>, userId: string) {
  return await h.t.run(async (ctx) =>
    ctx.db
      .query('resource_notes')
      .withIndex('by_user_resource', (q) => q.eq('user_id', userId).eq('resource_id', 'r1'))
      .collect(),
  );
}

describe('resource_notes', () => {
  it('the three saves create one row and never overwrite each other\'s column', async () => {
    const h = await setup();
    await h.owner.mutation(api.notes.saveCanvas, { resource_id: 'r1', canvas_data: CANVAS });
    let [row] = await storedNotes(h, OWNER.id);
    expect(row).toMatchObject({ sections: [], canvas_data: CANVAS, split_position: 50, user_id: OWNER.id });

    await h.owner.mutation(api.notes.saveSections, { resource_id: 'r1', sections: SECTIONS });
    await h.owner.mutation(api.notes.saveLayout, { resource_id: 'r1', split_position: 30 });
    const rows = await storedNotes(h, OWNER.id);
    expect(rows).toHaveLength(1);
    [row] = rows;
    expect(row).toMatchObject({ sections: SECTIONS, canvas_data: CANVAS, split_position: 30 });

    await h.owner.mutation(api.notes.saveCanvas, { resource_id: 'r1', canvas_data: null });
    expect((await storedNotes(h, OWNER.id))[0]).toMatchObject({ sections: SECTIONS, canvas_data: null, split_position: 30 });
    expect(await h.owner.query(api.notes.sections, { resource_id: 'r1' })).toEqual(SECTIONS);
  });

  it('a save starting from layout or sections fills the other columns with their defaults', async () => {
    const h = await setup();
    await h.owner.mutation(api.notes.saveLayout, { resource_id: 'r1', split_position: 70 });
    expect((await storedNotes(h, OWNER.id))[0]).toMatchObject({ sections: [], canvas_data: null, split_position: 70 });
    await h.guest.mutation(api.notes.saveSections, { resource_id: 'r1', sections: SECTIONS });
    expect((await storedNotes(h, GUEST.id))[0]).toMatchObject({ sections: SECTIONS, canvas_data: null, split_position: 50 });
  });

  it('each user reads and writes only their own row', async () => {
    const h = await setup();
    await h.owner.mutation(api.notes.saveSections, { resource_id: 'r1', sections: SECTIONS });
    expect(await h.guest.query(api.notes.sections, { resource_id: 'r1' })).toEqual([]);
    await h.guest.mutation(api.notes.saveLayout, { resource_id: 'r1', split_position: 25 });
    expect((await storedNotes(h, OWNER.id))[0].split_position).toBe(50);
    expect((await storedNotes(h, GUEST.id))[0].split_position).toBe(25);
  });

  it('refuses a resource that does not exist or the user may not read (family D)', async () => {
    const { owner, guest } = await setup();
    expect(await errorCode(owner.mutation(api.notes.saveSections, { resource_id: 'nope', sections: [] }))).toBe('not_found');
    expect(await errorCode(owner.mutation(api.notes.saveCanvas, { resource_id: 'guest-own', canvas_data: CANVAS }))).toBe('not_found');
    await guest.mutation(api.notes.saveCanvas, { resource_id: 'guest-own', canvas_data: CANVAS });
  });

  it('refuses a layout outside 20..80 and notes over the document cap', async () => {
    const { owner } = await setup();
    expect(await errorCode(owner.mutation(api.notes.saveLayout, { resource_id: 'r1', split_position: 10 }))).toBe('invalid');
    expect(await errorCode(owner.mutation(api.notes.saveLayout, { resource_id: 'r1', split_position: 40.5 }))).toBe('invalid');
    const huge = { blob: 'x'.repeat(1_000_001) };
    expect(await errorCode(owner.mutation(api.notes.saveCanvas, { resource_id: 'r1', canvas_data: huge }))).toBe('invalid');
  });

  it('refuses no session and an account off the allow-list', async () => {
    const { anonymous, outsider } = await setup();
    for (const caller of [anonymous, outsider]) {
      const expected = caller === anonymous ? 'unauthenticated' : 'forbidden';
      expect(await errorCode(caller.query(api.notes.sections, { resource_id: 'r1' }))).toBe(expected);
      expect(await errorCode(caller.mutation(api.notes.saveSections, { resource_id: 'r1', sections: [] }))).toBe(expected);
      expect(await errorCode(caller.mutation(api.notes.saveCanvas, { resource_id: 'r1', canvas_data: null }))).toBe(expected);
      expect(await errorCode(caller.mutation(api.notes.saveLayout, { resource_id: 'r1', split_position: 50 }))).toBe(expected);
      expect(await errorCode(caller.query(api.notes.studyPage, { resource_id: 'r1' }))).toBe(expected);
    }
  });
});

describe('notes.studyPage', () => {
  it('returns the resource, the caller\'s canvas and layout, and whether it has drills', async () => {
    const h = await setup();
    expect(await h.owner.query(api.notes.studyPage, { resource_id: 'r1' })).toEqual({
      resource: { title: 'Base', url: 'https://x', start_page: 2, end_page: 9 },
      canvas_data: null,
      split_position: 50,
      has_drills: false,
    });
    await h.owner.mutation(api.notes.saveCanvas, { resource_id: 'r1', canvas_data: CANVAS });
    await h.owner.mutation(api.notes.saveLayout, { resource_id: 'r1', split_position: 35 });
    await h.t.run(async (ctx) => {
      await insertRow(ctx, 'lesson_drills', { resource_id: 'r1', slug: 'd', title: 'D', text_en: 'd' });
    });
    expect(await h.owner.query(api.notes.studyPage, { resource_id: 'r1' })).toMatchObject({
      canvas_data: CANVAS,
      split_position: 35,
      has_drills: true,
    });
    // Another user's notes never show.
    expect(await h.guest.query(api.notes.studyPage, { resource_id: 'r1' })).toMatchObject({ canvas_data: null, split_position: 50 });
  });

  it('is null for a missing resource and for someone else\'s own resource', async () => {
    const { owner, guest } = await setup();
    expect(await owner.query(api.notes.studyPage, { resource_id: 'nope' })).toBeNull();
    expect(await owner.query(api.notes.studyPage, { resource_id: 'guest-own' })).toBeNull();
    expect((await guest.query(api.notes.studyPage, { resource_id: 'guest-own' }))?.resource.title).toBe('Guest');
  });
});

describe('data.notes on Convex', () => {
  it('goes through the port as the signed-in user and turns refusals into DataError', async () => {
    const h = await setup();
    const callers = { owner: h.owner, guest: h.guest } as const;
    const as = (token: string | null) => (token ? callers[token as keyof typeof callers] : h.anonymous);
    const transport: Transport = {
      query: (ref, args, token) => as(token).query(ref, args as never),
      mutation: (ref, args, token) => as(token).mutation(ref, args as never),
      action: (ref, args, token) => as(token).action(ref, args as never),
    };
    const owner = dataForUser('owner', transport);
    const guest = dataForUser('guest', transport);

    const created = await owner.notes.createAnnotation(SECTION, {
      selected_text: 'cache', prefix: '', suffix: '', segment_index: 0, note: null,
    });
    expect((await owner.notes.annotations(SECTION)).map((a) => a.id)).toEqual([created.id]);
    expect((await owner.notes.updateAnnotation(created.id, 'n')).note).toBe('n');
    const refused = await guest.notes.removeAnnotation(created.id).catch((error: unknown) => error);
    expect(isDataError(refused, 'not_found')).toBe(true);
    await owner.notes.removeAnnotation(created.id);
    expect(await owner.notes.annotations(SECTION)).toEqual([]);

    await owner.notes.saveSections('r1', SECTIONS);
    await owner.notes.saveCanvas('r1', CANVAS);
    await owner.notes.saveLayout('r1', 60);
    expect(await owner.notes.sections('r1')).toEqual(SECTIONS);
    expect(await owner.notes.studyPage('r1')).toMatchObject({ canvas_data: CANVAS, split_position: 60, has_drills: false });
    expect(await owner.notes.studyPage('guest-own')).toBeNull();
  });
});
