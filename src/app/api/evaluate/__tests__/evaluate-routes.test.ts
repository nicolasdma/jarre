/**
 * The evaluate routes of front D on a fake DataAccess (plan 6.1): what each
 * route asks of the port, and that its JSON keeps the contract of the
 * Supabase version (same keys, same shapes: src/app/evaluation/ and the
 * evaluation components read them).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataAccess } from '@/data';
import { fakeData, FAKE_USER } from '@/data/testing/fake';
import type { EvaluationDetail } from '@/data/ports/evaluations';

const session = vi.hoisted(() => ({ data: undefined as unknown }));

vi.mock('@/auth/session', () => ({
  getSession: async () => ({ user: FAKE_USER, forbidden: false, data: session.data, supabase: {} }),
}));
vi.mock('@/lib/api/rate-limit', () => ({
  checkTokenBudget: async () => ({ allowed: true, used: 0, limit: 1, remaining: 1 }),
}));
vi.mock('@/lib/db/token-usage', () => ({ logTokenUsage: async () => undefined }));
vi.mock('@/lib/llm/deepseek', async (original) => ({
  ...(await original<typeof import('@/lib/llm/deepseek')>()),
  callDeepSeek: async () => ({
    content: JSON.stringify({
      responses: [
        { questionIndex: 0, isCorrect: true, score: 90, feedback: 'Good' },
        { questionIndex: 1, isCorrect: false, score: 20, feedback: 'Weak' },
      ],
      overallScore: 55.4,
      summary: 'Half there',
    }),
    tokensUsed: 120,
  }),
}));

function use(data: DataAccess) {
  session.data = data;
}

function request(url: string, body?: unknown): Request {
  return new Request(`http://localhost${url}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
}

const params = <P,>(value: P) => ({ params: Promise.resolve(value) });

const DETAIL: EvaluationDetail = {
  evaluation: {
    id: 'e-1',
    user_id: FAKE_USER.id,
    resource_id: 'ddia-ch1',
    status: 'completed',
    overall_score: 80,
    prompt_version: 'v1',
    created_at: '2026-12-01T10:00:00.000Z',
    completed_at: '2026-12-01T10:05:00.000Z',
    predicted_score: null,
    voice_session_id: null,
    eval_method: 'text',
  },
  resource: { id: 'ddia-ch1', title: 'DDIA 1', type: 'book', author: 'Kleppmann' },
  questions: [
    {
      id: 'q-1',
      type: 'explanation',
      question: 'Explain',
      concept_id: 'reliability',
      concept_name: 'Reliability',
      response: {
        id: 'r-1',
        question_id: 'q-1',
        user_answer: 'Faults',
        is_correct: true,
        score: 90,
        feedback: 'Good',
        created_at: '2026-12-01T10:05:00.000Z',
      },
    },
    { id: 'q-2', type: 'scenario', question: 'Scale', concept_id: 'scale', concept_name: null, response: null },
  ],
};

beforeEach(() => {
  session.data = fakeData();
});

describe('GET /api/evaluate/[evaluationId]', () => {
  it('answers the detail in the shape of always', async () => {
    const get = vi.fn(async () => DETAIL);
    use(fakeData({ evaluations: { get } }));
    const { GET } = await import('../[evaluationId]/route');
    const response = await GET(request('/api/evaluate/e-1'), params({ evaluationId: 'e-1' }));
    expect(get).toHaveBeenCalledWith('e-1');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: 'e-1',
      overallScore: 80,
      createdAt: '2026-12-01T10:00:00.000Z',
      completedAt: '2026-12-01T10:05:00.000Z',
      status: 'completed',
      promptVersion: 'v1',
      resource: { id: 'ddia-ch1', title: 'DDIA 1', type: 'book', author: 'Kleppmann' },
      questions: [
        {
          id: 'q-1',
          type: 'explanation',
          question: 'Explain',
          conceptId: 'reliability',
          conceptName: 'Reliability',
          response: { userAnswer: 'Faults', score: 90, feedback: 'Good', isCorrect: true },
        },
        { id: 'q-2', type: 'scenario', question: 'Scale', conceptId: 'scale', conceptName: null, response: null },
      ],
    });
  });

  it('is 404 when the evaluation does not exist for the user', async () => {
    use(fakeData({ evaluations: { get: async () => null } }));
    const { GET } = await import('../[evaluationId]/route');
    const response = await GET(request('/api/evaluate/x'), params({ evaluationId: 'x' }));
    expect(response.status).toBe(404);
  });
});

describe('GET /api/evaluate/history', () => {
  it('passes the filter and the page, and answers the list with its pagination', async () => {
    const history = vi.fn(async () => ({
      evaluations: [{ evaluation: DETAIL.evaluation, resource: { id: 'ddia-ch1', title: 'DDIA 1', type: 'book' as const }, question_count: 2 }],
      total: 3,
    }));
    use(fakeData({ evaluations: { history } }));
    const { GET } = await import('../history/route');
    const response = await GET(request('/api/evaluate/history?resourceId=ddia-ch1&limit=1&offset=1'));
    expect(history).toHaveBeenCalledWith({ resource_id: 'ddia-ch1', limit: 1, offset: 1 });
    expect(await response.json()).toEqual({
      evaluations: [
        {
          id: 'e-1',
          overallScore: 80,
          createdAt: '2026-12-01T10:00:00.000Z',
          completedAt: '2026-12-01T10:05:00.000Z',
          status: 'completed',
          resource: { id: 'ddia-ch1', title: 'DDIA 1', type: 'book' },
          questionCount: 2,
        },
      ],
      pagination: { total: 3, limit: 1, offset: 1, hasMore: true },
    });
  });

  it('caps the limit at 50 and sends no filter without resourceId', async () => {
    const history = vi.fn(async () => ({ evaluations: [], total: 0 }));
    use(fakeData({ evaluations: { history } }));
    const { GET } = await import('../history/route');
    const response = await GET(request('/api/evaluate/history?limit=500'));
    expect(history).toHaveBeenCalledWith({ limit: 50, offset: 0 });
    expect((await response.json()).pagination).toEqual({ total: 0, limit: 50, offset: 0, hasMore: false });
  });
});

describe('POST /api/evaluate/retry-save', () => {
  const body = {
    resourceId: 'ddia-ch1',
    overallScore: 70,
    questions: [
      { type: 'explanation', question: 'Explain', conceptId: 'reliability', userAnswer: 'a' },
      { type: 'scenario', question: 'No concept', userAnswer: 'b' },
      { type: 'made-up', question: 'Bad type', conceptId: 'reliability', userAnswer: 'c' },
    ],
    responses: [
      { questionIndex: 0, isCorrect: true, score: 80, feedback: 'ok' },
      { questionIndex: 1, isCorrect: false, score: 10, feedback: 'no' },
      { questionIndex: 2, isCorrect: false, score: 10, feedback: 'no' },
    ],
  };

  it('records the evaluation with the questions the schema accepts', async () => {
    const record = vi.fn(async () => ({ evaluation_id: 'e-9' }));
    use(fakeData({ evaluations: { record } }));
    const { POST } = await import('../retry-save/route');
    const response = await POST(request('/api/evaluate/retry-save', body));
    expect(await response.json()).toEqual({ saved: true, evaluationId: 'e-9' });
    expect(record).toHaveBeenCalledWith({
      resource_id: 'ddia-ch1',
      overall_score: 70,
      predicted_score: null,
      prompt_version: 'unknown',
      questions: [
        {
          concept_id: 'reliability',
          type: 'explanation',
          question: 'Explain',
          response: { user_answer: 'a', is_correct: true, score: 80, feedback: 'ok' },
        },
      ],
    });
  });

  it('answers saved: false when the save fails, and 400 without a resource', async () => {
    use(fakeData({ evaluations: { record: async () => { throw new Error('down'); } } }));
    const { POST } = await import('../retry-save/route');
    expect(await (await POST(request('/api/evaluate/retry-save', body))).json()).toEqual({ saved: false });
    expect((await POST(request('/api/evaluate/retry-save', { overallScore: 1 }))).status).toBe(400);
  });
});

describe('POST /api/evaluate/submit', () => {
  it('resolves concepts by name, decides the levels and saves once', async () => {
    const saveContext = vi.fn(async () => ({
      concepts: [
        { id: 'reliability', name: 'Reliability' },
        { id: 'scalability', name: 'Scalability' },
      ],
      levels: { reliability: '0' as const, scalability: '0' as const },
    }));
    const save = vi.fn(async () => ({ evaluation_id: 'e-5', applied: ['reliability'], xp: null }));
    use(fakeData({ evaluations: { saveContext, save } }));
    const { POST } = await import('../submit/route');
    const response = await POST(
      request('/api/evaluate/submit', {
        resourceId: 'ddia-ch1',
        resourceTitle: 'DDIA 1',
        userId: FAKE_USER.id,
        predictedScore: 60,
        questions: [
          { type: 'explanation', question: 'Explain', conceptName: 'reliability', conceptDefinition: 'd', userAnswer: 'a' },
          { type: 'scenario', question: 'Scale', conceptName: 'Scalability', conceptDefinition: 'd', userAnswer: 'b' },
        ],
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      responses: [
        { questionIndex: 0, isCorrect: true, score: 90, feedback: 'Good' },
        { questionIndex: 1, isCorrect: false, score: 20, feedback: 'Weak' },
      ],
      overallScore: 55,
      summary: 'Half there',
      evaluationId: 'e-5',
      saved: true,
      tokensUsed: 120,
      xp: null,
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        resource_id: 'ddia-ch1',
        overall_score: 55.4,
        predicted_score: 60,
        eval_method: 'text',
        trigger_type: 'evaluation',
        mastery: [{ concept_id: 'reliability', from: '0', to: '1', score: 90 }],
        touch: ['scalability'],
      }),
    );
  });

  it('is 403 when the body names another user', async () => {
    use(fakeData());
    const { POST } = await import('../submit/route');
    const response = await POST(
      request('/api/evaluate/submit', { resourceId: 'r', userId: 'someone-else', questions: [{ type: 'x' }] }),
    );
    expect(response.status).toBe(403);
  });
});
