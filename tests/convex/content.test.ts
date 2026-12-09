/**
 * convex/content.ts against its access rows (docs/plan/2026-12-07-mapa-rls.md):
 * family C tables read by any allow-listed user, family D resources read when
 * base or the caller's own, and nothing for no session or an account off the
 * list.
 */

import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { bumpVersion } from '../../convex/model/content';
import { insertRow } from '../../convex/lib/rows';
import { errorCode, GUEST, harness, OWNER, service, wrongService, type TestConvex } from './harness';

const BASE = 'res-base';
const OWNERS = 'res-owner';

/** A base lesson with one of everything, a lesson of the owner's, and one archived. */
async function seedLessons(t: TestConvex) {
  await t.run(async (ctx) => {
    await insertRow(ctx, 'resources', { id: BASE, title: 'Base lesson', type: 'lecture', phase: '1', sort_order: 2 });
    await insertRow(ctx, 'resources', { id: 'res-base-2', title: 'Earlier', type: 'paper', phase: '1', sort_order: 1 });
    await insertRow(ctx, 'resources', { id: 'res-phase0', title: 'Phase zero', type: 'paper', phase: '0', sort_order: 0 });
    await insertRow(ctx, 'resources', {
      id: 'res-archived',
      title: 'Archived',
      type: 'paper',
      phase: '1',
      is_archived: true,
    });
    await insertRow(ctx, 'resources', {
      id: OWNERS,
      title: 'My lesson',
      type: 'article',
      phase: '1',
      created_by: OWNER.id,
      curriculum_source: 'user_generated',
    });
    await insertRow(ctx, 'resource_bodies', { resource_id: BASE, interview: { personas: ['p1'] }, activate_data: { summary: 'About' } });

    await insertRow(ctx, 'concepts', { id: 'c1', name: 'Caching', slug: 'caching', canonical_definition: 'Keep it close', phase: '1' });
    await insertRow(ctx, 'concepts', { id: 'c0', name: 'Memory', slug: 'memory', canonical_definition: 'Where it lives', phase: '0' });
    await insertRow(ctx, 'concept_prerequisites', { concept_id: 'c1', prerequisite_id: 'c0' });
    await insertRow(ctx, 'resource_concepts', { resource_id: BASE, concept_id: 'c1' });
    await insertRow(ctx, 'resource_concepts', { resource_id: BASE, concept_id: 'c0', is_prerequisite: true });

    await insertRow(ctx, 'resource_sections', {
      id: 's2',
      resource_id: BASE,
      concept_id: 'c1',
      section_title: 'Second',
      sort_order: 2,
      content_markdown: 'two',
    });
    await insertRow(ctx, 'resource_sections', {
      id: 's1',
      resource_id: BASE,
      concept_id: 'c1',
      section_title: 'First',
      sort_order: 1,
      content_markdown: 'one',
    });
    await insertRow(ctx, 'inline_quizzes', {
      id: 'q-on',
      section_id: 's1',
      resource_id: BASE,
      position_after_heading: 'h',
      format: 'mc',
      question_text: 'Q?',
      options: [{ label: 'a', text: 'A' }],
      correct_answer: 'a',
      explanation: 'because',
    });
    await insertRow(ctx, 'inline_quizzes', {
      id: 'q-off',
      section_id: 's1',
      resource_id: BASE,
      position_after_heading: 'h',
      format: 'tf',
      question_text: 'Old?',
      correct_answer: 'true',
      explanation: 'gone',
      is_active: false,
    });
    await insertRow(ctx, 'video_segments', {
      id: 'v1',
      section_id: 's1',
      resource_id: BASE,
      position_after_heading: 'h',
      youtube_video_id: 'yt',
      start_seconds: 0,
      end_seconds: 10,
    });

    const storage_id = await ctx.storage.store(new Blob(['mp3'], { type: 'audio/mpeg' }));
    await insertRow(ctx, 'lesson_audio', { path: 'base/d1.mp3', storage_id, sha256: 'x', bytes: 3, content_type: 'audio/mpeg' });
    await insertRow(ctx, 'lesson_drills', {
      resource_id: BASE,
      slug: 'b-later',
      priority: 2,
      title: 'Later',
      text_en: 'later',
    });
    await insertRow(ctx, 'lesson_drills', {
      resource_id: BASE,
      slug: 'a-first',
      priority: 1,
      title: 'First drill',
      text_en: 'first',
      audio_path: 'base/d1.mp3',
      concept_id: 'c1',
    });
    await insertRow(ctx, 'lesson_drills', {
      resource_id: BASE,
      slug: 'no-file',
      priority: 3,
      title: 'Missing audio',
      text_en: 'none',
      audio_path: 'base/missing.mp3',
    });

    await insertRow(ctx, 'concept_cards', {
      concept_id: 'c1',
      card_type: 'recall',
      front_content: { prompt: 'What?' },
      back_content: { definition: 'This' },
    });
    await insertRow(ctx, 'concept_cards', {
      concept_id: 'c1',
      card_type: 'cloze',
      front_content: {},
      back_content: {},
    });
    await insertRow(ctx, 'concept_cards', {
      concept_id: 'c0',
      card_type: 'recall',
      front_content: { prompt: 'Prereq?' },
      back_content: { definition: 'Not taught here' },
    });

    await insertRow(ctx, 'curriculum_phase_metadata', {
      phase: '1',
      sort_order: 1,
      title_es: 'Uno',
      title_en: 'One',
      objective_es: 'o',
      objective_en: 'o',
    });
  });
}

describe('content.lesson', () => {
  it('reads a base lesson in one call: sorted, active quizzes only, drills with their audio URL', async () => {
    const { t, guest } = await harness();
    await seedLessons(t);
    const lesson = await guest.query(api.content.lesson, { resource_id: BASE });
    expect(lesson).not.toBeNull();
    expect(lesson!.version).toBe(1);
    expect(lesson!.resource).toEqual({
      title: 'Base lesson',
      type: 'lecture',
      url: null,
      interview: { personas: ['p1'] },
      activate: { summary: 'About' },
    });
    expect(lesson!.sections.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(lesson!.quizzes.map((q) => q.id)).toEqual(['q-on']);
    expect(lesson!.videoSegments.map((v) => v.id)).toEqual(['v1']);
    expect(lesson!.drillRows.map((d) => d.slug)).toEqual(['a-first', 'b-later', 'no-file']);
    expect(lesson!.drillRows[0].audio_url).toMatch(/^https?:\/\//);
    expect(lesson!.drillRows[1].audio_url).toBeNull();
    expect(lesson!.drillRows[2].audio_url).toBeNull();
    const taught = lesson!.concepts.find((c) => c.concept_id === 'c1');
    expect(taught).toEqual({
      concept_id: 'c1',
      is_prerequisite: false,
      concepts: { id: 'c1', name: 'Caching', canonical_definition: 'Keep it close' },
    });
    expect(lesson!.drillRows[0]).not.toHaveProperty('_id');
  });

  it('hides someone else\'s lesson as if it did not exist (family D)', async () => {
    const { t, owner, guest } = await harness();
    await seedLessons(t);
    expect((await owner.query(api.content.lesson, { resource_id: OWNERS }))?.resource?.title).toBe('My lesson');
    expect(await guest.query(api.content.lesson, { resource_id: OWNERS })).toBeNull();
    expect(await guest.query(api.content.lessonVersion, { resource_id: OWNERS })).toBeNull();
    expect(await guest.query(api.content.lesson, { resource_id: 'nope' })).toBeNull();
  });

  it('refuses no session and an account off the list', async () => {
    const { t, anonymous, outsider } = await harness();
    await seedLessons(t);
    expect(await errorCode(anonymous.query(api.content.lesson, { resource_id: BASE }))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.content.lesson, { resource_id: BASE }))).toBe('forbidden');
    expect(await errorCode(outsider.query(api.content.lessonVersion, { resource_id: BASE }))).toBe('forbidden');
  });
});

describe('content.lessonVersion', () => {
  it('moves when a content write bumps the lesson', async () => {
    const { t, owner } = await harness();
    await seedLessons(t);
    expect(await owner.query(api.content.lessonVersion, { resource_id: BASE })).toBe(1);
    await t.run((ctx) => bumpVersion(ctx, BASE));
    expect(await owner.query(api.content.lessonVersion, { resource_id: BASE })).toBe(2);
    expect((await owner.query(api.content.lesson, { resource_id: BASE }))?.version).toBe(2);
  });
});

describe('content.feed', () => {
  it('reads the taught concepts and only their active recall cards', async () => {
    const { t, guest } = await harness();
    await seedLessons(t);
    const feed = await guest.query(api.content.feed, { resource_id: BASE });
    expect(feed?.taught.map((c) => c.id)).toEqual(['c1']);
    expect(feed?.cards.map((c) => c.front_content)).toEqual([{ prompt: 'What?' }]);
    expect(feed?.interview).toEqual({ personas: ['p1'] });
    expect(feed?.drillRows).toHaveLength(3);
    expect(feed?.quizzes.map((q) => q.id)).toEqual(['q-on']);
  });

  it('hides someone else\'s lesson and refuses an account off the list', async () => {
    const { t, guest, outsider } = await harness();
    await seedLessons(t);
    expect(await guest.query(api.content.feed, { resource_id: OWNERS })).toBeNull();
    expect(await errorCode(outsider.query(api.content.feed, { resource_id: BASE }))).toBe('forbidden');
  });
});

describe('content.interview and content.recallDrill', () => {
  it('read the interview block, and drills and sections only when asked', async () => {
    const { t, guest } = await harness();
    await seedLessons(t);
    const bare = await guest.query(api.content.interview, { resource_id: BASE, drills: false, sections: false });
    expect(bare).toEqual({ interview: { personas: ['p1'] }, drills: [], sections: [] });
    const full = await guest.query(api.content.interview, { resource_id: BASE, drills: true, sections: true });
    expect(full?.drills.map((d) => d.slug)).toEqual(['a-first', 'b-later', 'no-file']);
    expect(full?.sections.map((s) => s.section_title)).toEqual(['First', 'Second']);

    expect(await guest.query(api.content.recallDrill, { resource_id: BASE, slug: 'a-first' })).toEqual({
      interview: { personas: ['p1'] },
      drill: { title: 'First drill', text_en: 'first' },
    });
    expect(await guest.query(api.content.recallDrill, { resource_id: BASE, slug: 'nope' })).toBeNull();
  });

  it('hide someone else\'s lesson and refuse no session', async () => {
    const { t, guest, anonymous } = await harness();
    await seedLessons(t);
    await t.run(async (ctx) => {
      await insertRow(ctx, 'lesson_drills', { resource_id: OWNERS, slug: 'mine', title: 'Mine', text_en: 'm' });
    });
    expect(await guest.query(api.content.interview, { resource_id: OWNERS, drills: true, sections: true })).toBeNull();
    expect(await guest.query(api.content.recallDrill, { resource_id: OWNERS, slug: 'mine' })).toBeNull();
    expect(await errorCode(anonymous.query(api.content.recallDrill, { resource_id: BASE, slug: 'a-first' }))).toBe(
      'unauthenticated',
    );
  });
});

describe('content.resourcesWithDrills and content.conceptDefinitions', () => {
  it('say which resources have drills and which concepts exist', async () => {
    const { t, guest } = await harness();
    await seedLessons(t);
    expect(await guest.query(api.content.resourcesWithDrills, { resource_ids: [BASE, 'res-base-2', BASE] })).toEqual([BASE]);
    const defs = await guest.query(api.content.conceptDefinitions, { concept_ids: ['c1', 'missing'] });
    expect(defs).toEqual([{ id: 'c1', name: 'Caching', canonical_definition: 'Keep it close' }]);
  });

  it('refuse too many ids, no session and an account off the list', async () => {
    const { t, guest, anonymous, outsider } = await harness();
    await seedLessons(t);
    const many = Array.from({ length: 501 }, (_, i) => `id-${i}`);
    expect(await errorCode(guest.query(api.content.conceptDefinitions, { concept_ids: many }))).toBe('invalid');
    expect(await errorCode(guest.query(api.content.resourcesWithDrills, { resource_ids: many }))).toBe('invalid');
    expect(await errorCode(anonymous.query(api.content.conceptDefinitions, { concept_ids: ['c1'] }))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.content.resourcesWithDrills, { resource_ids: [BASE] }))).toBe('forbidden');
  });
});

describe('content.coreCurriculum', () => {
  it('reads the track\'s phases, concepts with prerequisites and its core resources by phase', async () => {
    const { t, guest } = await harness();
    await seedLessons(t);
    const curriculum = await guest.query(api.content.coreCurriculum, { track: 'ai' });
    expect(curriculum.phases.map((p) => p.title_en)).toEqual(['One']);
    expect(curriculum.concepts.map((c) => c.id).sort()).toEqual(['c0', 'c1']);
    expect(curriculum.prerequisites).toEqual([{ concept_id: 'c1', prerequisite_id: 'c0' }]);
    // Postgres enum order: phase '1' before '0'; inside a phase by sort_order. No archived, no user lesson.
    expect(curriculum.resources.map((r) => r.id)).toEqual(['res-base-2', BASE, 'res-phase0']);
    expect(curriculum.resourceConcepts).toHaveLength(2);
    expect((await guest.query(api.content.coreCurriculum, { track: 'other' })).resources).toEqual([]);
  });

  it('the service variant reads the same with the key and refuses a wrong one', async () => {
    const { t, anonymous, owner } = await harness();
    await seedLessons(t);
    const asService = await anonymous.query(api.content.coreCurriculumForService, { ...service, track: 'ai' });
    expect(asService).toEqual(await owner.query(api.content.coreCurriculum, { track: 'ai' }));
    expect(await errorCode(owner.query(api.content.coreCurriculumForService, { ...wrongService, track: 'ai' }))).toBe(
      'forbidden',
    );
    expect(await errorCode(anonymous.query(api.content.coreCurriculum, { track: 'ai' }))).toBe('unauthenticated');
  });
});

describe('content.copilotCatalog', () => {
  it('lists base, unarchived resources of the phases asked, by enum order then sort_order', async () => {
    const { t, owner } = await harness();
    await seedLessons(t);
    const catalog = await owner.query(api.content.copilotCatalog, { phases: ['0', '1', '1.5'] });
    expect(catalog.map((r) => r.id)).toEqual(['res-base-2', BASE, 'res-phase0']);
    expect(catalog.every((r) => r.id !== OWNERS && r.id !== 'res-archived')).toBe(true);
  });

  it('stops at 60 and refuses an account off the list', async () => {
    const { t, owner, outsider } = await harness();
    await t.run(async (ctx) => {
      for (let i = 0; i < 65; i++) {
        await insertRow(ctx, 'resources', { id: `r${i}`, title: `R${i}`, type: 'paper', phase: '2', sort_order: i });
      }
    });
    const catalog = await owner.query(api.content.copilotCatalog, { phases: ['2'] });
    expect(catalog).toHaveLength(60);
    expect(catalog[0].id).toBe('r0');
    expect(await errorCode(outsider.query(api.content.copilotCatalog, { phases: ['2'] }))).toBe('forbidden');
  });
});

describe('content functions do not leak a guest\'s lesson to the owner', () => {
  it('a lesson created by the guest is the guest\'s only', async () => {
    const { t, owner, guest } = await harness();
    await t.run(async (ctx) => {
      await insertRow(ctx, 'resources', { id: 'res-guest', title: 'Guest', type: 'paper', phase: '1', created_by: GUEST.id });
    });
    expect(await owner.query(api.content.lessonVersion, { resource_id: 'res-guest' })).toBeNull();
    expect(await guest.query(api.content.lessonVersion, { resource_id: 'res-guest' })).toBe(1);
  });
});
