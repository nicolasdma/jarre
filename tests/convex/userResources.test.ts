import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { getRow, insertRow } from '../../convex/lib/rows';
import { errorCode, GUEST, harness, OWNER, service, wrongService, type TestConvex } from './harness';

async function seedConcepts(t: TestConvex) {
  await t.run(async (ctx) => {
    await insertRow(ctx, 'concepts', { id: 'c-a', name: 'Alpha', slug: 'alpha', canonical_definition: 'A def', phase: '1' });
    await insertRow(ctx, 'concepts', { id: 'c-b', name: 'Beta', slug: 'beta', canonical_definition: 'B def', phase: '2' });
  });
}

const link = (concept_id: string, name = concept_id) => ({
  concept_id,
  relationship: 'extends',
  relevance_score: 0.9,
  extracted_concept_name: name,
  explanation: 'because',
});

async function ingested(as: Awaited<ReturnType<typeof harness>>['owner']) {
  const id = await as.mutation(api.userResources.startIngest, {
    title: 'An article',
    url: 'https://example.com/a',
    type: 'article',
    user_notes: null,
  });
  await as.mutation(api.userResources.saveRawContent, { id, raw_content: 'the text' });
  await as.mutation(api.userResources.finishIngest, {
    id,
    summary: 'short',
    extracted_concepts: [{ name: 'Alpha' }],
    coverage_score: 0.5,
    links: [link('c-a', 'alpha-ish'), link('missing-concept')],
    log_metadata: { title: 'An article' },
  });
  return id;
}

describe('userResources: ingestion and detail', () => {
  it('creates, completes and reads an own resource with its links, level and body', async () => {
    const { t, owner } = await harness();
    await seedConcepts(t);
    await t.run((ctx) => insertRow(ctx, 'concept_progress', { user_id: OWNER.id, concept_id: 'c-a', level: '2' }));
    const id = await ingested(owner);

    const detail = await owner.query(api.userResources.detail, { id, with_body: true });
    expect(detail?.resource.status).toBe('completed');
    expect(detail?.resource.user_id).toBe(OWNER.id);
    expect(detail?.raw_content).toBe('the text');
    // The link to a concept that does not exist was skipped, as the foreign key refused it.
    expect(detail?.links).toHaveLength(1);
    expect(detail?.links[0].concept?.canonical_definition).toBe('A def');
    expect(detail?.links[0].level).toBe('2');
    expect(detail?.links[0].link.source).toBe('ingestion');

    const withoutBody = await owner.query(api.userResources.detail, { id, with_body: false });
    expect(withoutBody?.raw_content).toBeNull();

    const logs = await t.run((ctx) => ctx.db.query('consumption_log').collect());
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ user_id: OWNER.id, user_resource_id: id, event_type: 'added', concepts_touched: ['c-a', 'missing-concept'] });
  });

  it('someone else\'s resource reads as none, and cannot be written or deleted', async () => {
    const { t, owner, guest } = await harness();
    await seedConcepts(t);
    const id = await ingested(owner);
    expect(await guest.query(api.userResources.detail, { id, with_body: true })).toBeNull();
    expect(await errorCode(guest.mutation(api.userResources.saveRawContent, { id, raw_content: 'x' }))).toBe('not_found');
    expect(
      await errorCode(
        guest.mutation(api.userResources.finishIngest, {
          id,
          summary: 's',
          extracted_concepts: [],
          coverage_score: 0,
          links: [link('c-b')],
          log_metadata: {},
        }),
      ),
    ).toBe('not_found');
    expect(await guest.mutation(api.userResources.remove, { id })).toBe(false);
    await guest.mutation(api.userResources.failIngest, { id });
    expect((await owner.query(api.userResources.detail, { id, with_body: false }))?.resource.status).toBe('completed');
  });

  it('refuses no session and an account off the list', async () => {
    const { anonymous, outsider } = await harness();
    const input = { title: 't', url: null, type: 'other', user_notes: 'n' };
    expect(await errorCode(anonymous.mutation(api.userResources.startIngest, input))).toBe('unauthenticated');
    expect(await errorCode(outsider.mutation(api.userResources.startIngest, input))).toBe('forbidden');
    expect(await errorCode(anonymous.query(api.userResources.detail, { id: 'x', with_body: false }))).toBe('unauthenticated');
  });
});

describe('userResources.remove', () => {
  it('deletes the links and the body (the old ON DELETE CASCADE) and clears the log\'s pointer', async () => {
    const { t, owner } = await harness();
    await seedConcepts(t);
    const id = await ingested(owner);
    expect(await owner.mutation(api.userResources.remove, { id })).toBe(true);

    const left = await t.run(async (ctx) => ({
      resource: await getRow(ctx, 'user_resources', id),
      links: await ctx.db.query('user_resource_concepts').collect(),
      bodies: await ctx.db.query('user_resource_bodies').collect(),
      logs: await ctx.db.query('consumption_log').collect(),
    }));
    expect(left.resource).toBeNull();
    expect(left.links).toHaveLength(0);
    expect(left.bodies).toHaveLength(0);
    expect(left.logs).toHaveLength(1);
    expect(left.logs[0].user_resource_id).toBeNull();
  });

  it('refuses while a voice session refers to it, as the foreign key without ON DELETE did', async () => {
    const { t, owner } = await harness();
    await seedConcepts(t);
    const id = await ingested(owner);
    await t.run((ctx) => insertRow(ctx, 'voice_sessions', { user_id: OWNER.id, user_resource_id: id, digest_attempts: 0 }));
    expect(await errorCode(owner.mutation(api.userResources.remove, { id }))).toBe('invalid');
    expect(await owner.query(api.userResources.detail, { id, with_body: false })).not.toBeNull();
  });
});

describe('userResources: voice exploration', () => {
  async function exploration(t: TestConvex, user_id: string, user_resource_id: string) {
    return await t.run(async (ctx) => {
      const session = await insertRow(ctx, 'voice_sessions', { user_id, user_resource_id, session_type: 'exploration', digest_attempts: 0 });
      await insertRow(ctx, 'voice_transcripts', { session_id: session.id, role: 'user', text: 'second', timestamp: '2026-12-07T10:00:02.000Z' });
      await insertRow(ctx, 'voice_transcripts', { session_id: session.id, role: 'model', text: 'first', timestamp: '2026-12-07T10:00:01.000Z' });
      return session.id;
    });
  }

  it('reads the own session\'s transcript in order, the resource, its links and the curriculum', async () => {
    const { t, owner } = await harness();
    await seedConcepts(t);
    const id = await ingested(owner);
    const sessionId = await exploration(t, OWNER.id, id);

    const context = await owner.query(api.userResources.explorationContext, { session_id: sessionId, user_resource_id: id });
    expect(context?.transcripts.map((row) => row.text)).toEqual(['first', 'second']);
    expect(context?.resource?.title).toBe('An article');
    expect(context?.links).toEqual([{ extracted_concept_name: 'alpha-ish', concept_id: 'c-a' }]);
    expect(context?.concepts.map((c) => c.name)).toEqual(['Alpha', 'Beta']);
  });

  it('someone else\'s session reads as none; someone else\'s resource has no title nor links (family B)', async () => {
    const { t, owner, guest } = await harness();
    await seedConcepts(t);
    const id = await ingested(owner);
    const ownerSession = await exploration(t, OWNER.id, id);
    expect(await guest.query(api.userResources.explorationContext, { session_id: ownerSession, user_resource_id: id })).toBeNull();

    const guestSession = await exploration(t, GUEST.id, id);
    const context = await guest.query(api.userResources.explorationContext, { session_id: guestSession, user_resource_id: id });
    expect(context?.resource).toBeNull();
    expect(context?.links).toEqual([]);
  });

  it('keeps new connections once, logs the talk and caches the summary', async () => {
    const { t, owner } = await harness();
    await seedConcepts(t);
    const id = await ingested(owner);
    const sessionId = await exploration(t, OWNER.id, id);

    await owner.mutation(api.userResources.saveExploration, {
      session_id: sessionId,
      user_resource_id: id,
      summary: 'We talked',
      connections: [link('c-a', 'alpha-ish'), link('c-b', 'beta-ish')],
      log_metadata: { sessionId },
    });

    const after = await t.run(async (ctx) => ({
      links: await ctx.db.query('user_resource_concepts').collect(),
      session: await getRow(ctx, 'voice_sessions', sessionId),
      logs: await ctx.db.query('consumption_log').collect(),
    }));
    expect(after.links.map((l) => [l.concept_id, l.source])).toEqual([
      ['c-a', 'ingestion'],
      ['c-b', 'voice_discovery'],
    ]);
    expect(after.session?.cached_summary).toBe('We talked');
    expect(after.logs.map((l) => l.event_type)).toEqual(['added', 'discussed']);
  });

  it('refuses to save over someone else\'s session', async () => {
    const { t, owner, guest } = await harness();
    await seedConcepts(t);
    const id = await ingested(owner);
    const sessionId = await exploration(t, OWNER.id, id);
    const call = guest.mutation(api.userResources.saveExploration, {
      session_id: sessionId,
      user_resource_id: id,
      summary: 'mine now',
      connections: [link('c-b')],
      log_metadata: {},
    });
    expect(await errorCode(call)).toBe('not_found');
  });
});

describe('userResources.syncFromCourse (service)', () => {
  async function course(t: TestConvex) {
    await seedConcepts(t);
    await t.run(async (ctx) => {
      await insertRow(ctx, 'resources', {
        id: 'yt-abc-11111111',
        title: 'A course',
        type: 'lecture',
        phase: '1',
        url: 'https://www.youtube.com/watch?v=abc',
        created_by: OWNER.id,
      });
      await insertRow(ctx, 'resource_bodies', { resource_id: 'yt-abc-11111111', activate_data: { summary: 'What it covers' } });
      await insertRow(ctx, 'resource_concepts', { resource_id: 'yt-abc-11111111', concept_id: 'c-a' });
      await insertRow(ctx, 'resource_concepts', { resource_id: 'yt-abc-11111111', concept_id: 'c-b' });
    });
  }

  it('mirrors the course once: same entry, links replaced, "added" logged once', async () => {
    const { t, owner, anonymous } = await harness();
    await course(t);
    const first = await anonymous.mutation(api.userResources.syncFromCourse, { ...service, user_id: OWNER.id, resource_id: 'yt-abc-11111111' });
    const second = await anonymous.mutation(api.userResources.syncFromCourse, { ...service, user_id: OWNER.id, resource_id: 'yt-abc-11111111' });
    expect(first.linksCount).toBe(2);
    expect(second.userResourceId).toBe(first.userResourceId);

    const detail = await owner.query(api.userResources.detail, { id: first.userResourceId!, with_body: false });
    expect(detail?.resource).toMatchObject({ type: 'youtube', status: 'completed', summary: 'What it covers' });
    expect(detail?.links.map((l) => l.link.extracted_concept_name).sort()).toEqual(['Alpha', 'Beta']);
    const added = await t.run((ctx) => ctx.db.query('consumption_log').collect());
    expect(added).toHaveLength(1);
    expect(added[0].metadata).toEqual({ source: 'pipeline', resourceId: 'yt-abc-11111111', linksCount: 2 });
  });

  it('a course that does not exist mirrors nothing', async () => {
    const { anonymous } = await harness();
    expect(await anonymous.mutation(api.userResources.syncFromCourse, { ...service, user_id: OWNER.id, resource_id: 'nope' })).toEqual({
      userResourceId: null,
      linksCount: 0,
    });
  });

  it('refuses a wrong key, even from a signed-in user', async () => {
    const { owner } = await harness();
    const call = owner.mutation(api.userResources.syncFromCourse, { ...wrongService, user_id: OWNER.id, resource_id: 'x' });
    expect(await errorCode(call)).toBe('forbidden');
  });
});
