/**
 * The routes of front F on a fake data layer (src/data/testing/fake.ts):
 * /api/resources, /api/insights and /api/pipeline. What each asks of
 * data.userResources, data.insights and data.pipeline, and what it answers.
 * No LLM is called: the paths tested end before one, or skip it.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeData, FAKE_USER, type FakeOverrides } from '@/data/testing/fake';
import type { DataAccess } from '@/data';
import type { UserResourceDetail } from '@/data/ports/userResources';
import type { PipelineJob } from '@/data/ports/pipeline';

let data: DataAccess;
let session: { user: typeof FAKE_USER | null; forbidden: boolean };

vi.mock('@/auth/session', () => ({
  getSession: async () => ({ ...session, data, supabase: {} }),
}));
vi.mock('@/lib/api/rate-limit', () => ({
  checkTokenBudget: async () => ({ allowed: true }),
}));
vi.mock('@/lib/ingest/content-resolver', () => ({
  resolveContent: async () => ({ rawContent: null, source: 'none' }),
}));
const startPipeline = vi.fn(async (_data: DataAccess, config: { jobId: string }) => config.jobId);
vi.mock('@/lib/pipeline/orchestrator', async (original) => ({
  ...(await original<typeof import('@/lib/pipeline/orchestrator')>()),
  startPipeline: (...args: Parameters<typeof startPipeline>) => startPipeline(...args),
}));

const resourceRoute = await import('../resources/[id]/route');
const { POST: ingest } = await import('../resources/ingest/route');
const { POST: explorationSummary } = await import('../resources/exploration-summary/route');
const insightsRoute = await import('../insights/route');
const { POST: startJob } = await import('../pipeline/route');
const { GET: jobStatus } = await import('../pipeline/[jobId]/route');

function use(overrides: FakeOverrides) {
  data = fakeData(overrides);
}

beforeEach(() => {
  session = { user: FAKE_USER, forbidden: false };
  data = fakeData();
  startPipeline.mockClear();
});

const request = (method: string, path: string, body?: unknown) =>
  new Request(`http://localhost${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const params = <P extends Record<string, string>>(value: P) => ({ params: Promise.resolve(value) });

const NOW = '2026-12-07T15:00:00.000Z';

function detail(): UserResourceDetail {
  return {
    resource: {
      id: 'ur-1', user_id: FAKE_USER.id, title: 'An article', url: null, type: 'article', user_notes: null,
      summary: 's', extracted_concepts: null, coverage_score: 0.5, status: 'completed', created_at: NOW, updated_at: NOW,
    },
    raw_content: 'the text',
    links: [
      {
        link: {
          id: 'l-1', user_resource_id: 'ur-1', concept_id: 'c-a', relationship: 'extends', relevance_score: 0.9,
          extracted_concept_name: 'alpha', explanation: null, source: 'ingestion', created_at: NOW,
        },
        concept: { id: 'c-a', name: 'Alpha', canonical_definition: 'A def' },
        level: '2',
      },
    ],
  };
}

describe('withAuth in front of every route', () => {
  it('no user is 401, an account off the list is 403', async () => {
    session = { user: null, forbidden: false };
    expect((await insightsRoute.GET(request('GET', '/api/insights'))).status).toBe(401);
    session = { user: FAKE_USER, forbidden: true };
    expect((await resourceRoute.DELETE(request('DELETE', '/api/resources/x'), params({ id: 'x' }))).status).toBe(403);
  });
});

describe('/api/resources/[id]', () => {
  it('GET answers the resource with its text and each link with its concept and level', async () => {
    const asked: unknown[] = [];
    use({ userResources: { detail: async (...args) => (asked.push(args), detail()) } });
    const response = await resourceRoute.GET(request('GET', '/api/resources/ur-1'), params({ id: 'ur-1' }));
    expect(response.status).toBe(200);
    expect(asked).toEqual([['ur-1', { withBody: true }]]);
    const body = await response.json();
    expect(body.resource).toMatchObject({ id: 'ur-1', raw_content: 'the text' });
    expect(body.links[0]).toMatchObject({
      concept_id: 'c-a',
      concept: { id: 'c-a', name: 'Alpha', definition: 'A def' },
      conceptName: 'Alpha',
      conceptDefinition: 'A def',
      masteryLevel: 2,
    });
  });

  it('GET of a resource that is not the user\'s is 404', async () => {
    use({ userResources: { detail: async () => null } });
    expect((await resourceRoute.GET(request('GET', '/api/resources/x'), params({ id: 'x' }))).status).toBe(404);
  });

  it('DELETE answers ok, also for one that is gone; a refusal is a 500 as before', async () => {
    use({ userResources: { remove: async () => false } });
    const ok = await resourceRoute.DELETE(request('DELETE', '/api/resources/x'), params({ id: 'x' }));
    expect(await ok.json()).toEqual({ ok: true });
    use({ userResources: { remove: async () => { throw new Error('a voice session refers to it'); } } });
    expect((await resourceRoute.DELETE(request('DELETE', '/api/resources/x'), params({ id: 'x' }))).status).toBe(500);
  });
});

describe('POST /api/resources/ingest', () => {
  it('validates the body before touching data', async () => {
    expect((await ingest(request('POST', '/api/resources/ingest', {}))).status).toBe(400);
    expect((await ingest(request('POST', '/api/resources/ingest', { title: 't' }))).status).toBe(400);
  });

  it('a resource without content is created, then marked failed, and the answer is 400', async () => {
    const calls: string[] = [];
    use({
      userResources: {
        startIngest: async (input) => (calls.push(`start:${input.type}`), 'ur-new'),
        failIngest: async (id) => void calls.push(`fail:${id}`),
      },
    });
    const response = await ingest(request('POST', '/api/resources/ingest', { title: 'Notes', userNotes: 'n', type: 'weird' }));
    expect(response.status).toBe(400);
    expect(calls[0]).toBe('start:other');
    expect(calls).toContain('fail:ur-new');
  });
});

describe('POST /api/resources/exploration-summary', () => {
  const body = { sessionId: 's-1', userResourceId: 'ur-1' };

  it('someone else\'s session is 404 with the old body', async () => {
    use({ userResources: { explorationContext: async () => null } });
    const response = await explorationSummary(request('POST', '/api/resources/exploration-summary', body));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Session not found' });
  });

  it('a session without transcript answers a null summary and writes nothing', async () => {
    use({ userResources: { explorationContext: async () => ({ transcripts: [], resource: null, links: [], concepts: [] }) } });
    const response = await explorationSummary(request('POST', '/api/resources/exploration-summary', body));
    expect(await response.json()).toEqual({ summary: null });
  });
});

describe('/api/insights', () => {
  it('GET answers the pending suggestions, and an empty list if the read fails', async () => {
    use({ insights: { pending: async () => [{ id: 'i-1' } as never] } });
    expect(await (await insightsRoute.GET(request('GET', '/api/insights'))).json()).toEqual({ suggestions: [{ id: 'i-1' }] });
    use({ insights: { pending: async () => { throw new Error('down'); } } });
    expect(await (await insightsRoute.GET(request('GET', '/api/insights'))).json()).toEqual({ suggestions: [] });
  });

  it('PATCH validates and answers ok, also for a suggestion that is not the user\'s', async () => {
    const set: unknown[] = [];
    use({ insights: { setStatus: async (...args) => (set.push(args), false) } });
    expect((await insightsRoute.PATCH(request('PATCH', '/api/insights', { id: 'i-1', status: 'maybe' }))).status).toBe(400);
    const response = await insightsRoute.PATCH(request('PATCH', '/api/insights', { id: 'i-1', status: 'dismissed' }));
    expect(await response.json()).toEqual({ ok: true });
    expect(set).toEqual([['i-1', 'dismissed']]);
  });

  it('POST without a trigger runs gap detection only and saves what it found', async () => {
    const saved: unknown[] = [];
    use({
      insights: {
        gaps: async () => ({
          stale: [{ concept_id: 'c-a', level: '2', last_evaluated_at: '2026-01-01T00:00:00.000Z' }],
          memory: [{ concept_id: 'c-b', open_questions: ['q1', 'q2'], misconceptions: [] }],
          names: { 'c-a': 'Alpha', 'c-b': 'Beta' },
        }),
        save: async (suggestions) => (saved.push(...suggestions), suggestions.length),
      },
    });
    const response = await insightsRoute.POST(request('POST', '/api/insights', {}));
    expect(await response.json()).toEqual({ generated: 2, saved: 2 });
    expect(saved).toMatchObject([
      { type: 'gap_detection', title: 'Alpha needs attention', concept_ids: ['c-a'] },
      { type: 'gap_detection', title: '2 open questions', action_type: 'freeform' },
    ]);
  });
});

describe('/api/pipeline', () => {
  it('a course already built is mirrored in the user\'s resources and not regenerated', async () => {
    const synced: unknown[] = [];
    use({
      pipeline: { courseState: async () => ({ sections: 2 }) },
      userResources: { syncFromCourse: async (...args) => (synced.push(args), { userResourceId: 'ur-1', linksCount: 1 }) },
    });
    const response = await startJob(request('POST', '/api/pipeline', { url: 'https://youtu.be/dQw4w9WgXcQ' }));
    const body = await response.json();
    expect(body).toMatchObject({ status: 'completed', alreadyExists: true });
    expect(synced).toEqual([[FAKE_USER.id, body.resourceId]]);
    expect(startPipeline).not.toHaveBeenCalled();
  });

  it('a new course starts a job in the user\'s language', async () => {
    use({ pipeline: { courseState: async () => null } });
    const response = await startJob(request('POST', '/api/pipeline', { url: 'https://youtu.be/dQw4w9WgXcQ' }));
    expect(await response.json()).toMatchObject({ status: 'queued' });
    expect(startPipeline).toHaveBeenCalledTimes(1);
    expect(startPipeline.mock.calls[0][1]).toMatchObject({ userId: FAKE_USER.id, targetLanguage: 'es' });
  });

  it('regenerating someone else\'s resource is refused; one the user cannot see is not found', async () => {
    use({ pipeline: { regenerationTarget: async () => ({ id: 'r', title: 't', url: 'https://youtu.be/dQw4w9WgXcQ', created_by: 'someone-else' }) } });
    expect((await startJob(request('POST', '/api/pipeline', { resourceId: 'r' }))).status).toBe(400);
    use({ pipeline: { regenerationTarget: async () => null } });
    const response = await startJob(request('POST', '/api/pipeline', { resourceId: 'r' }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Target resource not found' });
  });

  it('GET /api/pipeline/[jobId] answers the user\'s job, and 404 for one that is not theirs', async () => {
    const job = {
      id: 'job-1', user_id: FAKE_USER.id, url: 'u', video_id: null, title: null, language: 'es', status: 'processing',
      current_stage: 'segment', stages_completed: 1, total_stages: 6, resource_id: null, error: null, failed_stage: null,
      tokens_used: 0, created_at: NOW, updated_at: NOW, curriculum_resource_id: null,
    } satisfies PipelineJob;
    use({ pipeline: { job: async (id) => (id === 'job-1' ? job : null) } });
    const response = await jobStatus(request('GET', '/api/pipeline/job-1'), params({ jobId: 'job-1' }));
    expect(await response.json()).toEqual({
      jobId: 'job-1', status: 'processing', currentStage: 'segment', stagesCompleted: 1, totalStages: 6,
      resourceId: null, error: null, failedStage: null,
    });
    expect((await jobStatus(request('GET', '/api/pipeline/other'), params({ jobId: 'other' }))).status).toBe(404);
  });
});
