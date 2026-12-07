/**
 * A course a user generated is that user's (finding 2 of the access review,
 * 2026-12-07): its sections, its concepts and their definitions never reach
 * another user, through the functions that take a resource id and through
 * the reads that list concepts.
 */

import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { insertRow } from '../../convex/lib/rows';
import { errorCode, GUEST, harness, OWNER, service } from './harness';

const BASE = 'base-lesson';
const SECRET = 'guest-course';

async function setup() {
  const h = await harness();
  await h.t.run(async (ctx) => {
    const concept = (id: string, created_by: string | null) =>
      insertRow(ctx, 'concepts', {
        id, name: `Name of ${id}`, slug: id, canonical_definition: `Definition of ${id}`, phase: '1', created_by,
      });
    await concept('c-base', null);
    await concept('auto-guest', GUEST.id);
    await concept('auto-owner', OWNER.id);
    await insertRow(ctx, 'resources', { id: BASE, title: 'Base', type: 'lecture', phase: '1', section_count: 1 });
    await insertRow(ctx, 'resources', {
      id: SECRET, title: 'The guest video', type: 'lecture', phase: '1', section_count: 1, created_by: GUEST.id,
    });
    await insertRow(ctx, 'resource_concepts', { resource_id: BASE, concept_id: 'c-base' });
    await insertRow(ctx, 'resource_concepts', { resource_id: SECRET, concept_id: 'auto-guest' });
    const section = (id: string, resource_id: string, concept_id: string) =>
      insertRow(ctx, 'resource_sections', { id, resource_id, concept_id, section_title: id, sort_order: 1, content_markdown: '' });
    await section('s-base', BASE, 'c-base');
    await section('s-secret', SECRET, 'auto-guest');
    await insertRow(ctx, 'question_bank', { id: 'q-secret', concept_id: 'auto-guest', type: 'definition', question_text: 'Secret?', difficulty: 1 });
  });
  return h;
}

describe('a private course is its user\'s', () => {
  it('evaluations.saveContext, save and record: another user\'s course is not found', async () => {
    const { owner, guest } = await setup();
    expect(await errorCode(owner.query(api.evaluations.saveContext, { resource_id: SECRET, concept_ids: [] }))).toBe('not_found');
    const evaluation = {
      resource_id: SECRET, overall_score: 50, predicted_score: null, prompt_version: 'v', eval_method: 'text' as const,
      voice_session_id: null, trigger_type: 'evaluation' as const, questions: [], mastery: [], touch: [],
    };
    expect(await errorCode(owner.mutation(api.evaluations.save, evaluation))).toBe('not_found');
    expect(await errorCode(owner.mutation(api.evaluations.record, {
      resource_id: SECRET, overall_score: 50, predicted_score: null, prompt_version: 'v', questions: [],
    }))).toBe('not_found');
    // Its owner reads it.
    expect((await guest.query(api.evaluations.saveContext, { resource_id: SECRET, concept_ids: [] })).concepts)
      .toEqual([{ id: 'auto-guest', name: 'Name of auto-guest' }]);
  });

  it('review.byResource: another user\'s course reads as empty; its owner gets its questions', async () => {
    const { owner, guest } = await setup();
    expect(await owner.query(api.review.byResource, { resource_id: SECRET })).toEqual({ sections: [], questions: [] });
    expect((await guest.query(api.review.byResource, { resource_id: SECRET })).questions.map((q) => q.id)).toEqual(['q-secret']);
  });

  it('voice.start refuses a section or resource of another user\'s course, so scoringInput never sees its concepts', async () => {
    const { owner, guest } = await setup();
    const start = (caller: typeof owner, section_id: string | null, resource_id: string | null) =>
      caller.mutation(api.voice.start, { session_type: 'evaluation', section_id, resource_id, user_resource_id: null });
    expect(await errorCode(start(owner, 's-secret', null))).toBe('invalid');
    expect(await errorCode(start(owner, null, SECRET))).toBe('invalid');
    const { id } = await start(owner, 's-base', BASE);
    // A concept id of another user's course reads as no concept.
    expect((await owner.query(api.voice.scoringInput, { session_id: id, concept_id: 'auto-guest' })).concept).toBeNull();
    expect((await owner.query(api.voice.scoringInput, { session_id: id, concept_id: 'auto-owner' })).concept?.id).toBe('auto-owner');
    const guests = await start(guest, 's-secret', SECRET);
    const input = await guest.query(api.voice.scoringInput, { session_id: guests.id });
    expect(input.concepts.map((c) => c.id)).toEqual(['auto-guest']);
  });

  it('the concept lists: the curriculum and the caller\'s own, never another user\'s', async () => {
    const { t, owner } = await setup();
    const ids = (list: { id: string }[]) => list.map((c) => c.id).sort();
    expect(ids((await owner.query(api.review.deck, {})).concepts)).toEqual(['auto-owner', 'c-base']);
    expect(ids((await owner.query(api.screens.miSistema, {})).concepts)).toEqual(['auto-owner', 'c-base']);

    const session = await owner.mutation(api.voice.start, { session_type: 'exploration', section_id: null, resource_id: null, user_resource_id: null });
    const userResource = await t.run((ctx) =>
      insertRow(ctx, 'user_resources', { user_id: OWNER.id, title: 'Mine', type: 'article', status: 'completed' }),
    );
    const context = await owner.query(api.userResources.explorationContext, { session_id: session.id, user_resource_id: userResource.id });
    expect(ids(context!.concepts)).toEqual(['auto-owner', 'c-base']);
    expect(JSON.stringify(context)).not.toContain('auto-guest');
  });

  it('content.conceptDefinitions: another user\'s course concept reads as missing', async () => {
    const { owner } = await setup();
    const ids = ['c-base', 'auto-guest', 'auto-owner'];
    expect((await owner.query(api.content.conceptDefinitions, { concept_ids: ids })).map((c) => c.id).sort()).toEqual(['auto-owner', 'c-base']);
  });

  it('the curriculum a new course is linked to is the curriculum only', async () => {
    const { t } = await setup();
    const concepts = await t.query(api.pipeline.curriculumConcepts, { ...service });
    expect(concepts.map((c) => c.id)).toEqual(['c-base']);
  });
});
