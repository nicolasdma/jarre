/**
 * The three voice scoring routes of front E on a fake DataAccess (plan 6.1):
 * what each asks of the port, and that its JSON keeps the contract of the
 * Supabase version. DeepSeek is mocked and every text is made up.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataAccess } from '@/data';
import { fakeData, FAKE_USER } from '@/data/testing/fake';
import type { ScoringInput } from '@/data/ports/voice';

const session = vi.hoisted(() => ({ data: undefined as unknown, deepseek: [] as string[] }));

vi.mock('@/auth/session', () => ({
  getSession: async () => ({ user: FAKE_USER, forbidden: false, data: session.data, supabase: {} }),
}));
vi.mock('@/lib/api/rate-limit', () => ({
  checkTokenBudget: async () => ({ allowed: true, used: 0, limit: 1, remaining: 1 }),
}));
vi.mock('@/lib/db/token-usage', () => ({ logTokenUsage: async () => undefined }));
vi.mock('@/lib/llm/deepseek', async (original) => ({
  ...(await original<typeof import('@/lib/llm/deepseek')>()),
  callDeepSeek: vi.fn(async () => ({ content: session.deepseek.shift() ?? '{}', tokensUsed: 100 })),
}));
const saveEvaluationResults = vi.hoisted(() => vi.fn());
vi.mock('@/lib/evaluate/save-results', () => ({ saveEvaluationResults }));

const XP = {
  totalXp: 40, xpLevel: 1, dailyXp: 40, dailyTarget: 50, dailyGoalHit: false,
  streakDays: 1, longestStreak: 1, levelUp: false, streakMilestone: 0, xpAwarded: 15,
};

const SCORING = JSON.stringify({
  responses: [
    { questionIndex: 0, isCorrect: true, score: 90, feedback: 'Clear', neededHelp: false, understood: true, misconceptions: [], strengths: ['a made-up strength'] },
    { questionIndex: 1, isCorrect: false, score: 40, feedback: 'Thin', neededHelp: true, understood: false, misconceptions: ['a made-up misconception'], strengths: [] },
  ],
  overallScore: 84.6,
  summary: 'A made-up verdict',
});
const CONSOLIDATION = JSON.stringify({
  consolidation: [{
    conceptName: 'One', idealAnswer: 'An ideal answer.', divergence: 'A divergence.',
    connections: 'A connection.', reviewSuggestion: 'A suggestion.',
  }],
});

function turns(users: number): ScoringInput['transcripts'] {
  return Array.from({ length: users * 2 }, (_, i) => ({
    role: i % 2 ? 'user' : 'model',
    text: `made-up turn ${i + 1}`,
    timestamp: new Date(Date.UTC(2026, 11, 1, 10, 0, i)).toISOString(),
  }));
}

function scoring(overrides: Partial<ScoringInput> = {}): ScoringInput {
  return {
    session: { id: 'vs-1', resource_id: 'lesson-a', session_type: 'evaluation', duration_seconds: 400 },
    transcripts: turns(4),
    concepts: [
      { id: 'c-one', name: 'One', definition: 'One defined.' },
      { id: 'c-two', name: 'Two', definition: 'Two defined.' },
    ],
    concept: null,
    level: null,
    ...overrides,
  };
}

function use(data: DataAccess) {
  session.data = data;
}

function post(url: string, body: unknown): Request {
  return new Request(`http://localhost${url}`, { method: 'POST', body: JSON.stringify(body) });
}

const noParams = { params: Promise.resolve({}) };

beforeEach(() => {
  session.deepseek = [];
  saveEvaluationResults.mockReset();
  use(fakeData());
});

describe('POST /api/evaluate/voice-score', () => {
  it('scores, saves through the shared save with data, and stores the memory in one write', async () => {
    session.deepseek = [SCORING, CONSOLIDATION];
    const scoringInput = vi.fn(async () => scoring());
    const merge = vi.fn(async () => undefined);
    const data = fakeData({ voice: { scoringInput }, tutorMemory: { merge } });
    use(data);
    saveEvaluationResults.mockResolvedValue({ evaluationId: 'e-1', saved: true, xp: XP });
    const { POST } = await import('../voice-score/route');
    const response = await POST(post('/api/evaluate/voice-score', { voiceSessionId: 'vs-1' }), noParams);
    expect(response.status).toBe(200);
    expect(scoringInput).toHaveBeenCalledWith('vs-1');

    const saved = saveEvaluationResults.mock.calls[0][0];
    expect(Object.keys(saved).sort()).toEqual(
      ['data', 'evalMethod', 'parsed', 'promptVersion', 'questions', 'resourceId', 'triggerType', 'voiceSessionId'],
    );
    expect(saved).toMatchObject({
      data, resourceId: 'lesson-a', evalMethod: 'voice', voiceSessionId: 'vs-1', triggerType: 'voice_evaluation', promptVersion: 'voice-v2.0.0',
    });
    expect(saved.questions).toEqual([
      { conceptId: 'c-one', conceptName: 'One', type: 'explanation', question: 'made-up turn 1', userAnswer: 'made-up turn 2 made-up turn 4' },
      { conceptId: 'c-two', conceptName: 'Two', type: 'explanation', question: 'made-up turn 3', userAnswer: 'made-up turn 6 made-up turn 8' },
    ]);
    expect(merge).toHaveBeenCalledTimes(1);
    expect(merge).toHaveBeenCalledWith([
      { concept_id: 'c-one', misconceptions: [], strengths: ['a made-up strength'] },
      { concept_id: 'c-two', misconceptions: ['a made-up misconception'], strengths: [] },
    ]);

    const json = await response.json();
    expect(Object.keys(json).sort()).toEqual(
      ['consolidation', 'evaluationId', 'overallScore', 'responses', 'saved', 'summary', 'tokensUsed', 'xp'],
    );
    expect(json).toMatchObject({
      overallScore: 85, summary: 'A made-up verdict', evaluationId: 'e-1', saved: true, tokensUsed: 100, xp: XP,
      consolidation: [{ conceptName: 'One' }],
    });
    expect(json.responses.length).toBe(2);
  });

  it('a memory write that fails does not lose the scoring', async () => {
    session.deepseek = [SCORING, 'not json'];
    use(fakeData({
      voice: { scoringInput: async () => scoring() },
      tutorMemory: { merge: async () => { throw new Error('down'); } },
    }));
    saveEvaluationResults.mockResolvedValue({ evaluationId: 'e-1', saved: true, xp: null });
    const { POST } = await import('../voice-score/route');
    const response = await POST(post('/api/evaluate/voice-score', { voiceSessionId: 'vs-1' }), noParams);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ saved: true, consolidation: [] });
  });

  it('answers 400 before scoring for a session that is missing, of another kind, without resource, short or without concepts', async () => {
    const { POST } = await import('../voice-score/route');
    const cases: [Partial<ScoringInput>, string][] = [
      [{ session: null }, 'Voice session not found'],
      [{ session: { id: 'vs-1', resource_id: 'lesson-a', session_type: 'practice', duration_seconds: 400 } }, 'not an evaluation session'],
      [{ session: { id: 'vs-1', resource_id: null, session_type: 'evaluation', duration_seconds: 400 } }, 'no linked resource'],
      [{ transcripts: turns(3) }, 'Insufficient conversation: 3 user turns (minimum 4)'],
      [{ session: { id: 'vs-1', resource_id: 'lesson-a', session_type: 'evaluation', duration_seconds: 179 } }, 'Session too short: 179s'],
      [{ concepts: [] }, 'No concepts found for this resource'],
    ];
    for (const [overrides, message] of cases) {
      use(fakeData({ voice: { scoringInput: async () => scoring(overrides) } }));
      const response = await POST(post('/api/evaluate/voice-score', { voiceSessionId: 'vs-1' }), noParams);
      expect(response.status).toBe(400);
      expect(JSON.stringify(await response.json())).toContain(message);
    }
    expect((await POST(post('/api/evaluate/voice-score', {}), noParams)).status).toBe(400);
    expect(saveEvaluationResults).not.toHaveBeenCalled();
  });
});

describe('POST /api/evaluate/voice-practice-score', () => {
  const practice = (overrides: Partial<ScoringInput> = {}) =>
    scoring({ session: { id: 'vs-1', resource_id: 'lesson-a', session_type: 'practice', duration_seconds: 200 }, ...overrides });

  it('scores without saving an evaluation, stores the memory and the result on the session', async () => {
    session.deepseek = [SCORING, CONSOLIDATION];
    const merge = vi.fn(async () => undefined);
    const setPracticeResult = vi.fn(async () => undefined);
    use(fakeData({ voice: { scoringInput: async () => practice(), setPracticeResult }, tutorMemory: { merge } }));
    const { POST } = await import('../voice-practice-score/route');
    const response = await POST(post('/api/evaluate/voice-practice-score', { voiceSessionId: 'vs-1' }), noParams);
    const json = await response.json();
    expect(Object.keys(json).sort()).toEqual(['consolidation', 'overallScore', 'passedGate', 'responses', 'summary', 'tokensUsed']);
    expect(json).toMatchObject({ overallScore: 85, passedGate: true, summary: 'A made-up verdict', tokensUsed: 100 });
    expect(merge).toHaveBeenCalledTimes(1);
    expect(setPracticeResult).toHaveBeenCalledWith('vs-1', {
      responses: json.responses, overallScore: 85, summary: 'A made-up verdict', passedGate: true, consolidation: json.consolidation,
    });
    expect(saveEvaluationResults).not.toHaveBeenCalled();
  });

  it('a result that cannot be stored still answers the scores', async () => {
    session.deepseek = [SCORING, CONSOLIDATION];
    use(fakeData({
      voice: { scoringInput: async () => practice(), setPracticeResult: async () => { throw new Error('down'); } },
      tutorMemory: { merge: async () => undefined },
    }));
    const { POST } = await import('../voice-practice-score/route');
    expect((await POST(post('/api/evaluate/voice-practice-score', { voiceSessionId: 'vs-1' }), noParams)).status).toBe(200);
  });

  it('answers 400 for a session that is missing, not a practice, or too short', async () => {
    const { POST } = await import('../voice-practice-score/route');
    for (const overrides of [
      { session: null },
      { session: { id: 'vs-1', resource_id: 'lesson-a', session_type: 'evaluation', duration_seconds: 200 } },
      { transcripts: turns(2) },
      { session: { id: 'vs-1', resource_id: 'lesson-a', session_type: 'practice', duration_seconds: 119 } },
    ] as Partial<ScoringInput>[]) {
      use(fakeData({ voice: { scoringInput: async () => practice(overrides) } }));
      expect((await POST(post('/api/evaluate/voice-practice-score', { voiceSessionId: 'vs-1' }), noParams)).status).toBe(400);
    }
  });
});

describe('POST /api/evaluate/voice-teach-score', () => {
  const teach = (overrides: Partial<ScoringInput> = {}) =>
    scoring({
      session: { id: 'vs-1', resource_id: null, session_type: 'teaching', duration_seconds: 200 },
      transcripts: turns(3),
      concepts: [],
      concept: { id: 'c-one', name: 'One', definition: 'One defined.' },
      level: '3',
      ...overrides,
    });

  it('a score that earns it advances 3 to 4 in one write with the memory', async () => {
    session.deepseek = [SCORING];
    const scoringInput = vi.fn(async () => teach());
    const saveTeachResult = vi.fn(async () => ({ advanced: true, xp: XP }));
    use(fakeData({ voice: { scoringInput, saveTeachResult } }));
    const { POST } = await import('../voice-teach-score/route');
    const response = await POST(post('/api/evaluate/voice-teach-score', { voiceSessionId: 'vs-1', conceptId: 'c-one' }), noParams);
    expect(scoringInput).toHaveBeenCalledWith('vs-1', { concept_id: 'c-one' });
    expect(saveTeachResult).toHaveBeenCalledWith({
      session_id: 'vs-1', concept_id: 'c-one', advance_to: '4',
      memory: { misconceptions: [], strengths: ['a made-up strength'] },
    });
    const json = await response.json();
    expect(Object.keys(json).sort()).toEqual(
      ['masteryAdvanced', 'newLevel', 'overallScore', 'previousLevel', 'responses', 'summary', 'tokensUsed', 'xp'],
    );
    expect(json).toMatchObject({ overallScore: 85, masteryAdvanced: true, previousLevel: 3, newLevel: 4, xp: XP, tokensUsed: 100 });
  });

  it('a level that does not move asks for no advance', async () => {
    session.deepseek = [SCORING];
    const saveTeachResult = vi.fn(async () => ({ advanced: false, xp: XP }));
    use(fakeData({ voice: { scoringInput: async () => teach({ level: '1' }), saveTeachResult } }));
    const { POST } = await import('../voice-teach-score/route');
    const json = await (await POST(post('/api/evaluate/voice-teach-score', { voiceSessionId: 'vs-1', conceptId: 'c-one' }), noParams)).json();
    expect(saveTeachResult.mock.calls[0][0 as never]).toMatchObject({ advance_to: null });
    expect(json).toMatchObject({ masteryAdvanced: false, previousLevel: 1, newLevel: 1 });
  });

  it('answers 400 for a missing session, an unknown concept, a short conversation or missing ids', async () => {
    const saveTeachResult = vi.fn();
    const { POST } = await import('../voice-teach-score/route');
    for (const overrides of [{ session: null }, { concept: null }, { transcripts: turns(2) }] as Partial<ScoringInput>[]) {
      use(fakeData({ voice: { scoringInput: async () => teach(overrides), saveTeachResult } }));
      expect((await POST(post('/api/evaluate/voice-teach-score', { voiceSessionId: 'vs-1', conceptId: 'c-one' }), noParams)).status).toBe(400);
    }
    expect((await POST(post('/api/evaluate/voice-teach-score', { voiceSessionId: 'vs-1' }), noParams)).status).toBe(400);
    expect((await POST(post('/api/evaluate/voice-teach-score', { conceptId: 'c-one' }), noParams)).status).toBe(400);
    expect(saveTeachResult).not.toHaveBeenCalled();
  });
});
