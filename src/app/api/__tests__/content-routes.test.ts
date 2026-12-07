/**
 * The content routes against a fake data layer (plan 6.1): what each one asks
 * `data.content` for, and what it answers when the lesson is not readable.
 * No backend, no model: the session, the budget check and DeepSeek are stubbed.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataAccess } from '@/data';
import { FAKE_USER, fakeData, fakeProfile } from '@/data/testing/fake';
import type { CoreCurriculum } from '@/data/ports/content';

const session = vi.hoisted(() => ({ data: null as unknown as DataAccess }));

vi.mock('@/auth/session', () => ({
  getSession: async () => ({ user: FAKE_USER, forbidden: false, data: session.data, supabase: {} }),
}));
vi.mock('@/lib/api/rate-limit', () => ({
  checkTokenBudget: async () => ({ allowed: true }),
}));
vi.mock('@/lib/db/token-usage', () => ({ logTokenUsage: async () => {} }));
vi.mock('@/lib/llm/deepseek', async (actual) => ({
  ...(await actual<typeof import('@/lib/llm/deepseek')>()),
  callDeepSeek: vi.fn(async () => ({ content: '{"reply":"Start with phase 1.","suggestedResources":[]}', tokensUsed: 10 })),
}));

const { GET: definitions } = await import('../concepts/definitions/route');
const { GET: template } = await import('../curriculum/template/route');
const { POST: copilot } = await import('../curriculum/copilot/route');
const { POST: interviewReport } = await import('../interview/report/route');
const { POST: codingReport } = await import('../interview/coding-report/route');
const { POST: turnNotes } = await import('../interview/turn-notes/route');
const { POST: recallEval } = await import('../practice/recall-eval/route');

function post(body: unknown): Request {
  return new Request('http://test/api', { method: 'POST', body: JSON.stringify(body) });
}

const EMPTY_CURRICULUM: CoreCurriculum = { phases: [], concepts: [], prerequisites: [], resources: [], resourceConcepts: [] };

beforeEach(() => {
  session.data = fakeData();
});

describe('GET /api/concepts/definitions', () => {
  it('maps each concept name to its definition', async () => {
    const asked: string[][] = [];
    session.data = fakeData({
      content: {
        conceptDefinitions: async (ids) => {
          asked.push(ids);
          return [{ id: 'c1', name: 'Caching', canonical_definition: 'Keep it close' }];
        },
      },
    });
    const response = await definitions(new Request('http://test/api/concepts/definitions?ids=c1,,c2'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ definitions: { Caching: 'Keep it close' } });
    expect(asked).toEqual([['c1', 'c2']]);
  });

  it('refuses a request without ids or with too many', async () => {
    expect((await definitions(new Request('http://test/api/concepts/definitions'))).status).toBe(400);
    const many = Array.from({ length: 501 }, (_, i) => `c${i}`).join(',');
    expect((await definitions(new Request(`http://test/api/concepts/definitions?ids=${many}`))).status).toBe(400);
  });
});

describe('GET /api/curriculum/template', () => {
  it('builds the template from the signed-in user\'s read of the core curriculum', async () => {
    const tracks: string[] = [];
    session.data = fakeData({
      content: {
        coreCurriculum: async (track) => {
          tracks.push(track);
          return {
            ...EMPTY_CURRICULUM,
            concepts: [{ id: 'c1', name: 'Caching', phase: '1', canonical_definition: 'Keep' }],
            resources: [{ id: 'r1', title: 'Lesson', phase: '1', type: 'paper', url: null, estimated_hours: 2, sort_order: 0 }],
            resourceConcepts: [{ resource_id: 'r1', concept_id: 'c1', is_prerequisite: false }],
          };
        },
      },
    });
    const response = await template(new Request('http://test/api/curriculum/template'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(tracks).toEqual(['ai']);
    expect(JSON.stringify(body)).toContain('r1');
  });
});

describe('POST /api/curriculum/copilot', () => {
  it('grounds the reply on the base catalog of phases 0 to 3', async () => {
    const phasesAsked: string[][] = [];
    session.data = fakeData({
      account: {
        profile: async () => fakeProfile({ language: 'en', current_phase: '2' }),
      },
      content: {
        copilotCatalog: async (phases) => {
          phasesAsked.push(phases);
          return [{ id: 'r1', title: 'Lesson', phase: '1', type: 'paper', url: null, description: null, sort_order: 0 }];
        },
      },
    });
    const response = await copilot(post({ message: 'What next?' }));
    expect(response.status).toBe(200);
    expect((await response.json()).reply).toBe('Start with phase 1.');
    expect(phasesAsked).toEqual([['0', '1', '1.5', '2', '3']]);
  });
});

describe('the interview and practice routes', () => {
  const transcript = [
    { role: 'model', text: 'Tell me about caching.' },
    { role: 'user', text: 'Caching keeps data close to where it is used.' },
  ];

  function unreadable() {
    const asked: unknown[] = [];
    session.data = fakeData({
      content: {
        interviewLesson: async (resource_id, include) => {
          asked.push([resource_id, include]);
          return null;
        },
        recallDrill: async (resource_id, slug) => {
          asked.push([resource_id, slug]);
          return null;
        },
      },
    });
    return asked;
  }

  it('report reads the interview with drills and sections, and refuses a lesson it cannot read', async () => {
    const asked = unreadable();
    const response = await interviewReport(post({ resourceId: 'r1', transcript }));
    expect(response.status).toBe(400);
    expect(asked).toEqual([['r1', { drills: true, sections: true }]]);
  });

  it('coding-report reads the interview with drills', async () => {
    const asked = unreadable();
    const response = await codingReport(
      post({
        resourceId: 'r1',
        problemId: 'p1',
        transcript,
        finalCode: '',
        facts: {
          minutes: 10,
          elapsedSeconds: 60,
          firstEditSeconds: null,
          runs: 0,
          exampleRuns: 0,
          finalTests: { passed: 0, total: 0, failing: [] },
          hintsGiven: 0,
          checkIns: 0,
        },
      }),
    );
    expect(response.status).toBe(400);
    expect(asked).toEqual([['r1', { drills: true }]]);
  });

  it('turn-notes reads only the interview block', async () => {
    const asked = unreadable();
    const at = '2026-12-07T10:00:00.000Z';
    const response = await turnNotes(
      post({ resourceId: 'r1', transcript: transcript.map((l) => ({ ...l, startedAt: at, endedAt: at })) }),
    );
    expect(response.status).toBe(400);
    expect(asked).toEqual([['r1', {}]]);
  });

  it('recall-eval reads the one drill, and refuses a drill it cannot read', async () => {
    const asked = unreadable();
    const response = await recallEval(
      post({ resourceId: 'r1', drill: 'd1', transcript: 'caching keeps the data close to the code that reads it often' }),
    );
    expect(response.status).toBe(400);
    expect(asked).toEqual([['r1', 'd1']]);
  });
});
