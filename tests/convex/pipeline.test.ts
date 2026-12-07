/**
 * The pipeline domain: jobs, stage outputs in storage, and writing a course.
 * The course is written through the adapter (src/data/convex/pipeline.ts),
 * because cutting it into batches is part of what is tested.
 */

import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { getRow, insertRow } from '../../convex/lib/rows';
import { dataForService, dataForUser } from '../../src/data';
import type { Transport } from '../../src/data/convex/client';
import { sectionBatches } from '../../src/data/convex/pipeline';
import type { CourseWrite } from '../../src/data/ports/pipeline';
import { errorCode, GUEST, harness, OWNER, SERVICE_KEY, service, wrongService, type TestConvex } from './harness';

async function setup() {
  process.env.JARRE_SERVICE_KEY = SERVICE_KEY;
  const h = await harness();
  const callers = { owner: h.owner, guest: h.guest } as const;
  const as = (token: string | null) => (token ? callers[token as keyof typeof callers] : h.anonymous);
  const transport: Transport = {
    query: (ref, args, token) => as(token).query(ref, args as never),
    mutation: (ref, args, token) => as(token).mutation(ref, args as never),
    action: (ref, args, token) => as(token).action(ref, args as never),
  };
  return { ...h, server: dataForService(transport), asOwner: dataForUser('owner', transport), asGuest: dataForUser('guest', transport) };
}

async function seedCurriculum(t: TestConvex) {
  await t.run(async (ctx) => {
    await insertRow(ctx, 'concepts', { id: 'c-1', name: 'Zeta', slug: 'zeta', canonical_definition: 'Z', phase: '3' });
    await insertRow(ctx, 'concepts', { id: 'c-2', name: 'Alpha', slug: 'alpha', canonical_definition: 'A', phase: '3' });
    await insertRow(ctx, 'concepts', { id: 'c-3', name: 'Mu', slug: 'mu', canonical_definition: 'M', phase: '5' });
    await insertRow(ctx, 'resources', { id: 'r-last', title: 'Last in phase 3', type: 'lecture', phase: '3', sort_order: 40 });
  });
}

const createJob = (server: ReturnType<typeof dataForService>, id: string, user_id = OWNER.id) =>
  server.pipeline.createJob({ id, user_id, url: 'https://youtu.be/abc', title: null, language: 'es', total_stages: 6 });

describe('pipeline jobs', () => {
  it('the user reads an own job; someone else\'s reads as none', async () => {
    const { server, asOwner, asGuest } = await setup();
    await createJob(server, 'job-1');
    await server.pipeline.updateJob('job-1', { status: 'processing', current_stage: 'resolve', stages_completed: 1 });
    expect(await asOwner.pipeline.job('job-1')).toMatchObject({ status: 'processing', current_stage: 'resolve', stages_completed: 1, user_id: OWNER.id });
    expect(await asGuest.pipeline.job('job-1')).toBeNull();
  });

  it('a job that does not exist is left alone by updateJob, and an id is not reused', async () => {
    const { server, anonymous } = await setup();
    await server.pipeline.updateJob('nope', { status: 'failed' });
    await createJob(server, 'job-1');
    expect(await errorCode(anonymous.mutation(api.pipeline.createJob, { ...service, id: 'job-1', user_id: OWNER.id, url: 'u', title: null, language: 'es', total_stages: 6 }))).toBe('invalid');
  });

  it('lists the newest completed jobs of a video, without the current one', async () => {
    const { server } = await setup();
    for (const id of ['old', 'mid', 'current', 'new']) {
      await createJob(server, id);
      await server.pipeline.updateJob(id, { status: 'completed', video_id: 'abc' });
    }
    await createJob(server, 'other-video');
    await server.pipeline.updateJob('other-video', { status: 'completed', video_id: 'xyz' });
    expect(await server.pipeline.completedJobsForVideo('abc', { excludeJobId: 'current', limit: 2 })).toEqual(['new', 'mid']);
  });

  it('the server functions refuse a wrong key, even from a signed-in user', async () => {
    const { owner } = await setup();
    expect(await errorCode(owner.query(api.pipeline.jobOf, { ...wrongService, id: 'job-1' }))).toBe('forbidden');
    expect(await errorCode(owner.action(api.pipeline.saveStageOutput, { ...wrongService, job_id: 'job-1', stage: 'resolve', json: '{}' }))).toBe('forbidden');
  });

  it('the user functions refuse no session and an account off the list', async () => {
    const { anonymous, outsider } = await setup();
    expect(await errorCode(anonymous.query(api.pipeline.job, { id: 'job-1' }))).toBe('unauthenticated');
    expect(await errorCode(outsider.query(api.pipeline.job, { id: 'job-1' }))).toBe('forbidden');
  });
});

describe('pipeline stage outputs', () => {
  it('a 4 MB stage output is saved and read back (a document holds 1 MiB)', async () => {
    const { t, server } = await setup();
    await createJob(server, 'job-1');
    const content = { sections: [{ title: 'Big', contentMarkdown: 'x'.repeat(4 * 1024 * 1024) }] };
    await server.pipeline.saveStageOutput('job-1', 'content', content);

    expect(await server.pipeline.stageOutput('job-1', 'content')).toEqual(content);
    expect(await server.pipeline.stageOutput('job-1', 'resolve')).toBeNull();
    const rows = await t.run((ctx) => ctx.db.query('pipeline_stage_outputs').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].bytes).toBeGreaterThan(4 * 1024 * 1024);
  });

  it('saving a stage again replaces its file; every stage comes back with stageOutputs', async () => {
    const { t, server } = await setup();
    await createJob(server, 'job-1');
    await server.pipeline.saveStageOutput('job-1', 'resolve', { videoId: 'abc', try: 1 });
    await server.pipeline.saveStageOutput('job-1', 'resolve', { videoId: 'abc', try: 2 });
    await server.pipeline.saveStageOutput('job-1', 'segment', { sections: [1] });

    expect(await server.pipeline.stageOutputs('job-1')).toEqual({ resolve: { videoId: 'abc', try: 2 }, segment: { sections: [1] } });
    const files = await t.run((ctx) => ctx.db.system.query('_storage').collect());
    expect(files).toHaveLength(2);
  });

  it('refuses the output of a job that does not exist, and keeps no file of it', async () => {
    const { t, anonymous } = await setup();
    const call = anonymous.action(api.pipeline.saveStageOutput, { ...service, job_id: 'nope', stage: 'resolve', json: '{}' });
    expect(await errorCode(call)).toBe('not_found');
    expect(await t.run((ctx) => ctx.db.system.query('_storage').collect())).toHaveLength(0);
  });
});

function course(overrides: Partial<CourseWrite> = {}): CourseWrite {
  return {
    resourceId: 'yt-abc-11111111',
    requireExisting: false,
    userId: OWNER.id,
    title: 'The course',
    sourceTitle: 'The video',
    sourceUrl: 'https://www.youtube.com/watch?v=abc',
    newType: 'lecture',
    activateData: { summary: 'What it covers' },
    linkedConceptIds: ['c-1', 'c-2', 'c-3'],
    resourceConcepts: [
      { concept_id: 'c-1', is_prerequisite: false },
      { concept_id: 'gone', is_prerequisite: false },
    ],
    sections: [
      {
        title: 'Intro',
        concept_name: 'Zeta',
        concept_slug: 'zeta',
        candidate_concept_id: 'c-1',
        content_markdown: '# Intro',
        content_original: null,
        start_page: null,
        end_page: null,
      },
      {
        title: 'New topic',
        concept_name: 'Brand New',
        concept_slug: 'brand-new',
        candidate_concept_id: null,
        content_markdown: '# New',
        content_original: null,
        start_page: 1,
        end_page: 2,
      },
    ],
    quizzes: [
      {
        sectionTitle: 'Intro',
        rows: [
          {
            position_after_heading: 'Intro',
            sort_order: 1,
            format: 'tf',
            question_text: 'True?',
            options: null,
            correct_answer: 'true',
            explanation: 'yes',
            justification_hint: null,
          },
        ],
      },
      { sectionTitle: 'Missing section', rows: [] },
    ],
    videoSegments: [
      {
        sectionTitle: 'New topic',
        rows: [{ position_after_heading: 'New', sort_order: 1, youtube_video_id: 'abc', start_seconds: 0, end_seconds: 30, label: null }],
      },
    ],
    ...overrides,
  };
}

describe('pipeline.writeCourse', () => {
  it('creates the course in its concepts\' phase, last in it, with a concept for every section', async () => {
    const { t, server } = await setup();
    await seedCurriculum(t);
    const written = await server.pipeline.writeCourse(course());
    expect(written).toEqual({ phase: '3', sectionsCreated: 2, quizzesCreated: 1, videoSegmentsCreated: 1, unmatchedSectionTitles: ['Missing section'] });

    const stored = await t.run(async (ctx) => ({
      resource: await getRow(ctx, 'resources', 'yt-abc-11111111'),
      body: await ctx.db.query('resource_bodies').collect(),
      links: await ctx.db.query('resource_concepts').collect(),
      sections: await ctx.db.query('resource_sections').collect(),
      created: await getRow(ctx, 'concepts', 'auto-brand-new'),
      quizzes: await ctx.db.query('inline_quizzes').collect(),
      segments: await ctx.db.query('video_segments').collect(),
    }));
    expect(stored.resource).toMatchObject({ phase: '3', sort_order: 50, type: 'lecture', created_by: OWNER.id, curriculum_source: 'user_generated' });
    expect(stored.resource!.content_version).toBeGreaterThan(1);
    expect(stored.body[0].activate_data).toEqual({ summary: 'What it covers' });
    // A link to a concept that does not exist is skipped, as its foreign key refused it.
    expect(stored.links.map((l) => l.concept_id).sort()).toEqual(['auto-brand-new', 'c-1']);
    expect(stored.sections.map((s) => [s.section_title, s.concept_id, s.sort_order])).toEqual([
      ['Intro', 'c-1', 1],
      ['New topic', 'auto-brand-new', 2],
    ]);
    // The concept is the course's user's, and its definition does not carry the source's title.
    expect(stored.created).toMatchObject({ phase: '3', canonical_definition: 'Key topic: New topic', created_by: OWNER.id });
    expect(stored.created!.canonical_definition).not.toContain('The video');
    expect(stored.quizzes[0]).toMatchObject({ resource_id: 'yt-abc-11111111', section_id: stored.sections[0].id });
    expect(stored.segments[0]).toMatchObject({ resource_id: 'yt-abc-11111111', section_id: stored.sections[1].id });
  });

  it('regenerating replaces quizzes, segments, sections and links, and keeps a curriculum resource\'s place', async () => {
    const { t, server } = await setup();
    await seedCurriculum(t);
    await t.run((ctx) => insertRow(ctx, 'resources', { id: 'kz-1', title: 'Old', type: 'video', phase: '7', sort_order: 3 }));
    await server.pipeline.writeCourse(course({ resourceId: 'kz-1', requireExisting: true }));
    const quizId = await t.run(async (ctx) => (await ctx.db.query('inline_quizzes').first())!.id);
    await t.run((ctx) =>
      insertRow(ctx, 'quiz_translations', { quiz_id: quizId, language: 'en', question_text: 'q', explanation: 'e', content_hash: 'h' }),
    );

    await server.pipeline.writeCourse(course({ resourceId: 'kz-1', requireExisting: true, title: 'Regenerated' }));
    const stored = await t.run(async (ctx) => ({
      resource: await getRow(ctx, 'resources', 'kz-1'),
      sections: await ctx.db.query('resource_sections').collect(),
      quizzes: await ctx.db.query('inline_quizzes').collect(),
      segments: await ctx.db.query('video_segments').collect(),
      translations: await ctx.db.query('quiz_translations').collect(),
    }));
    expect(stored.resource).toMatchObject({ title: 'Regenerated', phase: '7', sort_order: 3, type: 'lecture', url: 'https://www.youtube.com/watch?v=abc' });
    // The count the library reads follows the sections, not twice the course.
    expect(stored.resource).toMatchObject({ section_count: 2, drill_count: 0 });
    expect(stored.sections).toHaveLength(2);
    expect(stored.quizzes).toHaveLength(1);
    expect(stored.segments).toHaveLength(1);
    expect(stored.translations).toHaveLength(0);
  });

  it('a section the question bank points at stays, as its foreign key blocked the DELETE', async () => {
    const { t, server } = await setup();
    await seedCurriculum(t);
    await server.pipeline.writeCourse(course());
    const sectionId = await t.run(async (ctx) => (await ctx.db.query('resource_sections').first())!.id);
    await t.run((ctx) =>
      insertRow(ctx, 'question_bank', { concept_id: 'c-1', type: 'definition', question_text: 'q', difficulty: 1, resource_section_id: sectionId }),
    );
    await server.pipeline.writeCourse(course());
    const sections = await t.run((ctx) => ctx.db.query('resource_sections').collect());
    expect(sections).toHaveLength(4);
    expect((await t.run((ctx) => getRow(ctx, 'resources', 'yt-abc-11111111')))?.section_count).toBe(4);
  });

  it('regenerating takes the learners\' rows of the removed sections as Postgres did', async () => {
    const { t, server } = await setup();
    await seedCurriculum(t);
    await server.pipeline.writeCourse(course());
    const [first, second] = await t.run(async (ctx) => (await ctx.db.query('resource_sections').collect()).map((s) => s.id));
    await t.run(async (ctx) => {
      // ON DELETE CASCADE: annotations, voice sessions with their transcripts and digested evidence.
      await insertRow(ctx, 'section_annotations', { user_id: OWNER.id, section_id: first, selected_text: 'marked' });
      await insertRow(ctx, 'voice_sessions', { id: 'vs-1', user_id: OWNER.id, section_id: first });
      await insertRow(ctx, 'voice_transcripts', { session_id: 'vs-1', role: 'user', text: 'hi' });
      await insertRow(ctx, 'learner_evidence', {
        id: 1, user_id: OWNER.id, resource_id: 'yt-abc-11111111', section_id: first, session_id: 'vs-1',
        source: 'voice', kind: 'claim', statement: 'said it', at: '2026-12-01T00:00:00.000Z',
      });
      // ON DELETE SET NULL: exercise results and evidence that is not of a deleted session.
      await insertRow(ctx, 'exercise_results', {
        user_id: OWNER.id, exercise_id: 'ex-1', section_id: second, exercise_type: 'sequence', score: 80, is_correct: true,
      });
      await insertRow(ctx, 'learner_evidence', {
        id: 2, user_id: OWNER.id, resource_id: 'yt-abc-11111111', section_id: second,
        source: 'quiz', kind: 'claim', statement: 'knew it', at: '2026-12-01T00:00:00.000Z',
      });
      // A session of another section of another lesson is not touched.
      await insertRow(ctx, 'voice_sessions', { id: 'vs-other', user_id: OWNER.id, section_id: 'elsewhere' });
    });

    await server.pipeline.writeCourse(course());
    const stored = await t.run(async (ctx) => ({
      sections: (await ctx.db.query('resource_sections').collect()).map((s) => s.id),
      annotations: await ctx.db.query('section_annotations').collect(),
      sessions: (await ctx.db.query('voice_sessions').collect()).map((s) => s.id),
      transcripts: await ctx.db.query('voice_transcripts').collect(),
      results: await ctx.db.query('exercise_results').collect(),
      evidence: await ctx.db.query('learner_evidence').collect(),
    }));
    expect(stored.sections).toHaveLength(2);
    expect(stored.sections).not.toContain(first);
    expect(stored.annotations).toHaveLength(0);
    expect(stored.sessions).toEqual(['vs-other']);
    expect(stored.transcripts).toHaveLength(0);
    expect(stored.results).toHaveLength(1);
    expect(stored.results[0]).toMatchObject({ exercise_id: 'ex-1', section_id: null });
    expect(stored.evidence).toHaveLength(1);
    expect(stored.evidence[0]).toMatchObject({ id: 2, section_id: null });
  });

  it('a section with a voice session an evaluation refers to stays, with its learners\' rows', async () => {
    const { t, server } = await setup();
    await seedCurriculum(t);
    await server.pipeline.writeCourse(course());
    const first = await t.run(async (ctx) => (await ctx.db.query('resource_sections').first())!.id);
    await t.run(async (ctx) => {
      await insertRow(ctx, 'section_annotations', { user_id: OWNER.id, section_id: first, selected_text: 'marked' });
      await insertRow(ctx, 'voice_sessions', { id: 'vs-1', user_id: OWNER.id, section_id: first });
      await insertRow(ctx, 'evaluations', {
        user_id: OWNER.id, resource_id: 'yt-abc-11111111', prompt_version: 'v1', voice_session_id: 'vs-1', eval_method: 'voice',
      });
    });
    await server.pipeline.writeCourse(course());
    const stored = await t.run(async (ctx) => ({
      sections: await ctx.db.query('resource_sections').collect(),
      annotations: await ctx.db.query('section_annotations').collect(),
      sessions: await ctx.db.query('voice_sessions').collect(),
    }));
    expect(stored.sections).toHaveLength(4);
    expect(stored.annotations).toHaveLength(1);
    expect(stored.sessions).toHaveLength(1);
  });

  it('regenerating a curriculum resource that does not exist fails', async () => {
    const { server } = await setup();
    const error = await server.pipeline.writeCourse(course({ resourceId: 'nope', requireExisting: true })).catch((e) => e);
    expect(error?.code).toBe('invalid');
  });

  it('cuts large sections into batches that keep their order', () => {
    const big = (title: string) => ({ ...course().sections[0], title, content_markdown: 'x'.repeat(1024 * 1024) });
    const batches = sectionBatches([big('a'), big('b'), big('c')]);
    expect(batches.length).toBeGreaterThan(1);
    expect(batches.flat().map((s) => s.title)).toEqual(['a', 'b', 'c']);
  });

  it('the background quizzes go only to the course\'s own sections', async () => {
    const { t, server } = await setup();
    await seedCurriculum(t);
    await server.pipeline.writeCourse(course({ quizzes: [] }));
    const sections = await server.pipeline.courseSectionIds('yt-abc-11111111');
    const row = course().quizzes[0].rows[0];
    const inserted = await server.pipeline.insertQuizzes('yt-abc-11111111', [
      { ...row, section_id: sections[0].id },
      { ...row, section_id: 'someone-elses-section' },
    ]);
    expect(inserted).toBe(1);
    expect(await t.run((ctx) => ctx.db.query('inline_quizzes').collect())).toHaveLength(1);
  });
});

describe('pipeline: concepts and the routes\' reads', () => {
  it('reads the curriculum by name, optionally by phases', async () => {
    const { t, server } = await setup();
    await seedCurriculum(t);
    expect((await server.pipeline.curriculumConcepts()).map((c) => c.name)).toEqual(['Alpha', 'Mu', 'Zeta']);
    expect((await server.pipeline.curriculumConcepts(['5'])).map((c) => c.id)).toEqual(['c-3']);
  });

  it('reuses a concept by id or slug and creates the rest in the phase', async () => {
    const { t, server } = await setup();
    await seedCurriculum(t);
    const ensured = await server.pipeline.ensureConcepts('5', [
      { id: 'auto-alpha', name: 'Alpha again', slug: 'alpha', canonical_definition: 'dup' },
      { id: 'auto-fresh', name: 'Fresh', slug: 'fresh', canonical_definition: 'new one' },
    ], OWNER.id);
    expect(ensured).toEqual([
      { id: 'c-2', name: 'Alpha', slug: 'alpha', isNew: false },
      { id: 'auto-fresh', name: 'Fresh', slug: 'fresh', isNew: true },
    ]);
    const fresh = await t.run(async (ctx) => await getRow(ctx, 'concepts', 'auto-fresh'));
    expect(fresh).toMatchObject({ phase: '5', created_by: OWNER.id });
    // The new concept is the owner's: it never becomes curriculum another course links to.
    expect((await server.pipeline.curriculumConcepts()).map((c) => c.id)).not.toContain('auto-fresh');
  });

  it('the phase of a course: its concepts\', else the user\'s, else 0', async () => {
    const { t, server } = await setup();
    await seedCurriculum(t);
    expect(await server.pipeline.targetPhase(['c-1', 'c-2', 'c-3'], OWNER.id)).toBe('3');
    await t.run(async (ctx) => {
      const profile = await getRow(ctx, 'user_profiles', OWNER.id);
      await ctx.db.patch(profile!._id, { current_phase: '4' });
    });
    expect(await server.pipeline.targetPhase([], OWNER.id)).toBe('4');
    expect(await server.pipeline.targetPhase([], 'nobody')).toBe('0');
  });

  it('a resource can be regenerated if it is base or own; someone else\'s reads as none (family D)', async () => {
    const { t, asOwner, asGuest, server } = await setup();
    await seedCurriculum(t);
    await server.pipeline.writeCourse(course());
    expect(await asOwner.pipeline.regenerationTarget('yt-abc-11111111')).toMatchObject({ created_by: OWNER.id });
    expect(await asGuest.pipeline.regenerationTarget('yt-abc-11111111')).toBeNull();
    expect(await asGuest.pipeline.regenerationTarget('r-last')).toMatchObject({ created_by: null });
    expect(await asOwner.pipeline.courseState('yt-abc-11111111')).toEqual({ sections: 2 });
    expect(await asGuest.pipeline.courseState('yt-abc-11111111')).toBeNull();
    expect(await asOwner.pipeline.courseState('nope')).toBeNull();
  });

  it('the script copies a resource into a target and finds the most recently active user', async () => {
    const { t, server } = await setup();
    await seedCurriculum(t);
    await t.run(async (ctx) => {
      const profile = await getRow(ctx, 'user_profiles', GUEST.id);
      await ctx.db.patch(profile!._id, { updated_at: '2999-01-01T00:00:00.000Z' });
    });
    const { resource, latest_user_id } = await server.pipeline.scriptSource('r-last');
    expect(resource?.title).toBe('Last in phase 3');
    expect(latest_user_id).toBe(GUEST.id);

    const target = {
      id: 'kz-target',
      title: 'Copy',
      url: 'https://youtu.be/abc',
      type: 'lecture' as const,
      phase: '3' as const,
      sort_order: 41,
      estimated_hours: null,
      author: null,
      description: null,
      created_by: OWNER.id,
      language: 'es',
    };
    await server.pipeline.upsertTargetResource(target);
    await server.pipeline.upsertTargetResource({ ...target, title: 'Copy 2' });
    const stored = await t.run((ctx) => getRow(ctx, 'resources', 'kz-target'));
    expect(stored).toMatchObject({ title: 'Copy 2', is_archived: false, curriculum_source: 'user_generated' });
  });
});
