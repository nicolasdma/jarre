/**
 * The screens domain (front H): the library and "Mi sistema" in one read each.
 * What the old queries guaranteed: only base, unarchived core resources with
 * at least one concept (the `!inner` join), in the enum's phase order; a
 * user's own progress, evaluations and resources only; and the library never
 * reads `resource_bodies` (the lesson's heavy columns).
 */

import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import type { MutationCtx } from '../../convex/_generated/server';
import { insertRow } from '../../convex/lib/rows';
import { readLibrary, readMiSistema } from '../../convex/screens';
import { recordVoiceSeconds } from '../../convex/model/usage';
import { errorCode, GUEST, harness, OWNER, type TestConvex } from './harness';

type Phase = '1' | '2' | '10' | '0';

async function seedCatalog(t: TestConvex) {
  await t.run(async (ctx: MutationCtx) => {
    const concept = (id: string, phase: Phase, track = 'ai') =>
      insertRow(ctx, 'concepts', { id, name: `Concept ${id}`, slug: id, canonical_definition: `def ${id}`, phase, track });
    await concept('c-base', '1');
    await concept('c-mid', '2');
    await concept('c-late', '10');
    await concept('c-travel', '1', 'travel');
    await ctx.db.insert('concept_prerequisites', { concept_id: 'c-mid', prerequisite_id: 'c-base' });

    const resource = (id: string, phase: Phase, sort_order: number, extra: Record<string, unknown> = {}) =>
      insertRow(ctx, 'resources', { id, title: `Resource ${id}`, type: 'paper', phase, sort_order, track: 'ai', ...extra });
    await resource('r-late', '10', 0);
    // The counts are what the library reads (kept by convex/model/content.ts on every write).
    await resource('r-mid', '2', 1, { drill_count: 1 });
    await resource('r-first', '1', 2, { section_count: 1 });
    await resource('r-first-b', '1', 1);
    await resource('r-no-concepts', '1', 0);
    await resource('r-archived', '1', 0, { is_archived: true });
    await resource('r-own', '1', 0, { created_by: OWNER.id });
    await resource('r-generated', '1', 0, { curriculum_source: 'generated' });
    for (const id of ['r-late', 'r-mid', 'r-first', 'r-first-b', 'r-archived', 'r-own', 'r-generated']) {
      await ctx.db.insert('resource_concepts', { resource_id: id, concept_id: 'c-base', is_prerequisite: false });
    }
    await ctx.db.insert('resource_concepts', { resource_id: 'r-mid', concept_id: 'c-mid', is_prerequisite: true });
    await ctx.db.insert('resource_concepts', { resource_id: 'r-mid', concept_id: 'c-travel', is_prerequisite: true });

    await insertRow(ctx, 'resource_sections', {
      resource_id: 'r-first',
      concept_id: 'c-base',
      section_title: 'One',
      sort_order: 0,
      content_markdown: 'text',
    });
    await insertRow(ctx, 'lesson_drills', { resource_id: 'r-mid', slug: 'd1', priority: 1, title: 'Drill', text_en: 'Say it' });
    await ctx.db.insert('resource_bodies', { resource_id: 'r-first', interview: { huge: true }, activate_data: null });

    await insertRow(ctx, 'projects', { id: 'p-1', title: 'Build', phase: '1', description: 'Do it', track: 'ai' });
    await insertRow(ctx, 'projects', { id: 'p-travel', title: 'Trip', phase: '1', description: 'Go', track: 'travel' });
    await ctx.db.insert('project_concepts', { project_id: 'p-1', concept_id: 'c-base' });

    // The owner's progress; the guest has its own, which the owner never sees.
    for (const [user_id, level] of [[OWNER.id, '2'], [GUEST.id, '4']] as const) {
      await insertRow(ctx, 'concept_progress', { user_id, concept_id: 'c-mid', level });
      await insertRow(ctx, 'concept_progress', { user_id, concept_id: 'c-travel', level });
      await insertRow(ctx, 'learn_progress', { user_id, resource_id: 'r-first', current_step: 'learn', active_section: user_id === OWNER.id ? 3 : 9, completed_sections: [1, 2], section_state: {} });
      await insertRow(ctx, 'project_progress', { user_id, project_id: 'p-1', status: user_id === OWNER.id ? 'in_progress' : 'completed' });
    }
    await insertRow(ctx, 'evaluations', { user_id: OWNER.id, resource_id: 'r-first', status: 'completed', prompt_version: 'v1', overall_score: 60, completed_at: '2026-12-01T00:00:00.000Z' });
    await insertRow(ctx, 'evaluations', { user_id: OWNER.id, resource_id: 'r-first', status: 'completed', prompt_version: 'v1', overall_score: 90, completed_at: '2026-12-03T00:00:00.000Z' });
    await insertRow(ctx, 'evaluations', { user_id: OWNER.id, resource_id: 'r-mid', status: 'in_progress', prompt_version: 'v1' });
    await insertRow(ctx, 'evaluations', { user_id: GUEST.id, resource_id: 'r-mid', status: 'completed', prompt_version: 'v1', overall_score: 10, completed_at: '2026-12-02T00:00:00.000Z' });

    const userResource = (id: string, user_id: string, status: string, created_at: string) =>
      insertRow(ctx, 'user_resources', { id, user_id, title: `UR ${id}`, type: 'article', status, created_at });
    await userResource('ur-done', OWNER.id, 'completed', '2026-12-01T00:00:00.000Z');
    await userResource('ur-busy', OWNER.id, 'processing', '2026-12-02T00:00:00.000Z');
    await userResource('ur-failed', OWNER.id, 'failed', '2026-12-03T00:00:00.000Z');
    await userResource('ur-guest', GUEST.id, 'completed', '2026-12-04T00:00:00.000Z');
    const link = (user_resource_id: string, concept_id: string, source: string) =>
      insertRow(ctx, 'user_resource_concepts', { user_resource_id, concept_id, extracted_concept_name: concept_id, source });
    await link('ur-done', 'c-base', 'ingestion');
    await link('ur-done', 'c-mid', 'manual');
    await link('ur-failed', 'c-late', 'ingestion');
    await link('ur-guest', 'c-base', 'ingestion');

    await insertRow(ctx, 'token_usage', { user_id: OWNER.id, category: 'tutor', tokens: 50, created_at: '2026-12-02T00:00:00.000Z' });
    await ctx.db.insert('usage_daily', { user_id: OWNER.id, day: '2026-12-02', category: 'tutor', tokens: 50 });
    await recordVoiceSeconds(ctx, OWNER.id, '2026-12-02T10:00:00.000Z', 90);
  });
}

describe('screens.library', () => {
  it('lists the base core resources of the track that have concepts, in phase order', async () => {
    const { owner, t } = await harness();
    await seedCatalog(t);
    const screen = await owner.query(api.screens.library, { track: 'ai', month: null });
    // '10' after '2' (the enum's order, not the text's), then sort_order inside a phase.
    expect(screen.resources.map((r) => r.id)).toEqual(['r-first-b', 'r-first', 'r-mid', 'r-late']);
    const first = screen.resources.find((r) => r.id === 'r-first')!;
    expect([first.hasSections, first.hasDrills, first.progress]).toEqual([true, false, { active_section: 3, completed_sections: [1, 2] }]);
    expect(first).not.toHaveProperty('interview');
    const mid = screen.resources.find((r) => r.id === 'r-mid')!;
    expect([mid.hasSections, mid.hasDrills, mid.progress]).toEqual([false, true, null]);
    expect(screen.usage).toBeNull();
  });

  it('gives only the caller\'s own levels, evaluations, projects and resources', async () => {
    const { owner, t } = await harness();
    await seedCatalog(t);
    const screen = await owner.query(api.screens.library, { track: 'ai', month: '2026-12' });
    // The prerequisite of another track does not count (the old `concepts.track` filter).
    expect(screen.conceptLevels).toEqual({ 'c-mid': '2' });
    expect(screen.evaluations.map((e) => e.overall_score)).toEqual([90, 60]);
    expect(screen.projects).toEqual([
      {
        id: 'p-1',
        title: 'Build',
        phase: '1',
        description: 'Do it',
        deliverables: [],
        status: 'in_progress',
        concepts: [{ id: 'c-base', name: 'Concept c-base' }],
      },
    ]);
    expect(screen.userResources.map((r) => r.id)).toEqual(['ur-busy', 'ur-done']);
    expect(screen.userResourceLinks.map((l) => [l.user_resource_id, l.concept_id, l.concept?.phase])).toEqual([
      ['ur-done', 'c-base', '1'],
      ['ur-done', 'c-mid', '2'],
    ]);
    expect(screen.usage).toEqual({ tokens: 50, voice_seconds: 90 });
  });

  it('never reads resource_bodies, nor another user\'s rows', async () => {
    const { t } = await harness();
    await seedCatalog(t);
    const read = await t.run(async (ctx) => {
      const tables = new Set<string>();
      const db = new Proxy(ctx.db, {
        get(target, key, receiver) {
          if (key === 'query') {
            return (table: string) => {
              tables.add(table);
              return target.query(table as never);
            };
          }
          return Reflect.get(target, key, receiver);
        },
      });
      const watched = { ...ctx, db } as typeof ctx;
      const library = await readLibrary(watched, OWNER.id, 'ai', '2026-12');
      await readMiSistema(watched, OWNER.id);
      return { tables: [...tables], library };
    });
    expect(read.tables).not.toContain('resource_bodies');
    expect(JSON.stringify(read.library)).not.toContain(GUEST.id);
    expect(JSON.stringify(read.library)).not.toContain('ur-guest');
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await harness();
    expect(await errorCode(anonymous.query(api.screens.library, { track: 'ai', month: null }))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.screens.library, { track: 'ai', month: null }))).toBe('forbidden');
  });
});

describe('screens.miSistema', () => {
  it('gives every concept in phase order and only the caller\'s progress, resources and ingestion links', async () => {
    const { owner, t } = await harness();
    await seedCatalog(t);
    const graph = await owner.query(api.screens.miSistema, {});
    expect(graph.concepts.map((c) => c.id)).toEqual(['c-base', 'c-travel', 'c-mid', 'c-late']);
    expect(graph.prerequisites).toEqual([{ concept_id: 'c-mid', prerequisite_id: 'c-base' }]);
    expect(graph.progress.map((p) => p.level)).toEqual(['2', '2']);
    expect(graph.resources.map((r) => r.id)).toEqual(['ur-done']);
    // The ingestion's links of any own resource; never a manual one, never the guest's.
    expect(graph.resourceLinks.map((l) => [l.user_resource_id, l.concept_id]).sort()).toEqual([
      ['ur-done', 'c-base'],
      ['ur-failed', 'c-late'],
    ]);
  });

  it('refuses no session', async () => {
    const { anonymous } = await harness();
    expect(await errorCode(anonymous.query(api.screens.miSistema, {}))).toBe('unauthenticated');
  });
});
