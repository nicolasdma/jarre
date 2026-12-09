/**
 * The voice routes of front E on a fake DataAccess (plan 6.1): what each route
 * asks of the port, and that its JSON keeps the contract of the Supabase
 * version (the voice hooks and the tutor's prompt read these keys).
 *
 * No network: the summary model and DeepSeek are mocked, and every text is
 * made up.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataAccess } from '@/data';
import { fakeData, FAKE_USER } from '@/data/testing/fake';
import type { ConceptMemory } from '@/data/ports/tutorMemory';
import type { DigestInput } from '@/data/ports/voice';

const session = vi.hoisted(() => ({
  data: undefined as unknown,
  service: undefined as unknown,
  signedIn: true,
  after: [] as Promise<unknown>[],
}));

vi.mock('@/auth/session', () => ({
  getSession: async () => ({
    user: session.signedIn ? FAKE_USER : null,
    forbidden: false,
    data: session.data,
  }),
}));
vi.mock('@/data', async (original) => ({
  ...(await original<typeof import('@/data')>()),
  dataForService: () => session.service,
}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (task: () => Promise<unknown>) => {
    session.after.push(task());
  },
}));
vi.mock('@/lib/token-usage', () => ({ logTokenUsage: async () => undefined }));
vi.mock('@/lib/voice/memory', () => ({ generateConversationSummary: vi.fn(async () => 'A made-up summary.') }));
vi.mock('@/lib/llm/deepseek', async (original) => ({
  ...(await original<typeof import('@/lib/llm/deepseek')>()),
  callDeepSeek: vi.fn(async () => ({
    content: JSON.stringify({
      items: [
        { kind: 'explained', section: 1, verdict: 'correct', resolved: null, statement: 'explained a made-up idea', quote: 'my made-up words', seq: 1 },
        { kind: 'tutor_question', section: null, verdict: null, resolved: null, statement: 'a made-up question', quote: null, seq: 2 },
      ],
    }),
    tokensUsed: 50,
  })),
}));

process.env.VOICE_SESSION_TOKEN_SECRET = 'a-made-up-secret-for-tests-0123456789';

function use(data: DataAccess, service: DataAccess = fakeData()) {
  session.data = data;
  session.service = service;
}

function request(url: string, body?: unknown, headers?: Record<string, string>): Request {
  return new Request(
    `http://localhost${url}`,
    body === undefined ? {} : { method: 'POST', body: JSON.stringify(body), headers },
  );
}

const noParams = { params: Promise.resolve({}) };
const afterResponse = () => Promise.all(session.after.splice(0));

async function writeToken(sessionId: string, userId: string = FAKE_USER.id) {
  const { issueVoiceSessionWriteToken } = await import('@/lib/voice/session-write-token');
  return issueVoiceSessionWriteToken({ sessionId, userId });
}

function memoryRow(concept_id: string, overrides: Partial<ConceptMemory> = {}): ConceptMemory {
  return {
    id: `m-${concept_id}`,
    user_id: FAKE_USER.id,
    concept_id,
    misconceptions: ['a made-up misconception'],
    strengths: [],
    escalation_level: 'pump',
    updated_at: '2026-12-01T10:00:00.000Z',
    analogies: [],
    open_questions: ['a made-up question'],
    personal_examples: [],
    connections_made: [],
    mastery: null,
    last_seen_at: null,
    asked_questions: [],
    ...overrides,
  } as ConceptMemory;
}

beforeEach(() => {
  session.signedIn = true;
  session.after = [];
  use(fakeData());
});

describe('POST /api/voice/session/start', () => {
  it('opens the session and answers its id with a write token for it', async () => {
    const start = vi.fn(async () => ({ id: 'vs-1' }));
    use(fakeData({ voice: { start } }));
    const { POST } = await import('../session/start/route');
    const response = await POST(request('/api/voice/session/start', { sectionId: 's-1', resourceId: 'lesson-a' }), noParams);
    expect(response.status).toBe(200);
    expect(start).toHaveBeenCalledWith({ session_type: 'teaching', section_id: 's-1', resource_id: 'lesson-a', user_resource_id: null });
    const json = await response.json();
    expect(Object.keys(json).sort()).toEqual(['sessionId', 'writeToken']);
    const { verifyVoiceSessionWriteToken } = await import('@/lib/voice/session-write-token');
    expect(verifyVoiceSessionWriteToken(json.writeToken)).toMatchObject({ sid: 'vs-1', uid: FAKE_USER.id });
  });

  it('carries the section only for a teaching session, and checks what each type needs', async () => {
    const start = vi.fn(async () => ({ id: 'vs-2' }));
    use(fakeData({ voice: { start } }));
    const { POST } = await import('../session/start/route');
    await POST(request('/api/voice/session/start', { sessionType: 'practice', sectionId: 's-1', resourceId: 'lesson-a' }), noParams);
    expect(start).toHaveBeenLastCalledWith({ session_type: 'practice', section_id: null, resource_id: 'lesson-a', user_resource_id: null });
    await POST(request('/api/voice/session/start', { sessionType: 'exploration', userResourceId: 'ur-1' }), noParams);
    expect(start).toHaveBeenLastCalledWith({ session_type: 'exploration', section_id: null, resource_id: null, user_resource_id: 'ur-1' });

    for (const body of [{}, { sessionType: 'evaluation' }, { sessionType: 'exploration' }, { sessionType: 'karaoke' }]) {
      expect((await POST(request('/api/voice/session/start', body), noParams)).status).toBe(400);
    }
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('answers 500 when the store refuses, and 401 without a session', async () => {
    use(fakeData({ voice: { start: async () => { throw new Error('refused'); } } }));
    const { POST } = await import('../session/start/route');
    expect((await POST(request('/api/voice/session/start', { sectionId: 's-1' }), noParams)).status).toBe(500);
    session.signedIn = false;
    expect((await POST(request('/api/voice/session/start', { sectionId: 's-1' }), noParams)).status).toBe(401);
  });
});

describe('POST /api/voice/session/transcript', () => {
  it('stores a batch as the user of the write token', async () => {
    const appendTranscript = vi.fn(async (_s: string, _u: string, rows: unknown[]) => ({ stored: rows.length }));
    use(fakeData(), fakeData({ voice: { appendTranscript } }));
    const { POST } = await import('../session/transcript/route');
    const response = await POST(
      request('/api/voice/session/transcript', {
        sessionId: 'vs-1',
        writeToken: await writeToken('vs-1'),
        events: [
          { turnId: 'vs-1-1', seq: 1, role: 'user', text: 'made-up line', timestamp: '2026-12-01T10:00:00.000Z' },
          { turnId: 'vs-1-2', seq: 2, role: 'model', text: 'made-up answer', timestamp: 'not a date' },
        ],
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, accepted: 2 });
    const [sessionId, userId, rows] = appendTranscript.mock.calls[0];
    expect([sessionId, userId]).toEqual(['vs-1', FAKE_USER.id]);
    expect(rows).toMatchObject([
      { role: 'user', text: 'made-up line', timestamp: '2026-12-01T10:00:00.000Z', client_turn_id: 'vs-1-1', client_seq: 1 },
      { role: 'model', text: 'made-up answer', client_turn_id: 'vs-1-2', client_seq: 2 },
    ]);
  });

  it('takes the token from the header and the legacy single-event body', async () => {
    const appendTranscript = vi.fn(async () => ({ stored: 1 }));
    use(fakeData(), fakeData({ voice: { appendTranscript } }));
    const { POST } = await import('../session/transcript/route');
    const response = await POST(
      request('/api/voice/session/transcript', { role: 'user', text: 'made-up line' }, { 'x-voice-session-token': await writeToken('vs-9') }),
    );
    expect(await response.json()).toEqual({ ok: true, accepted: 1 });
    expect(appendTranscript.mock.calls[0].slice(0, 2)).toEqual(['vs-9', FAKE_USER.id]);
  });

  it('refuses no token, a bad token, another session, bad events and too many, storing nothing', async () => {
    const appendTranscript = vi.fn(async () => ({ stored: 0 }));
    use(fakeData(), fakeData({ voice: { appendTranscript } }));
    const { POST } = await import('../session/transcript/route');
    const token = await writeToken('vs-1');
    const post = (body: unknown) => POST(request('/api/voice/session/transcript', body));
    expect((await post({ sessionId: 'vs-1', events: [] })).status).toBe(401);
    expect((await post({ sessionId: 'vs-1', writeToken: 'forged', events: [] })).status).toBe(401);
    expect((await post({ sessionId: 'vs-2', writeToken: token, events: [{ role: 'user', text: 'x' }] })).status).toBe(400);
    expect((await post({ writeToken: token, events: [] })).status).toBe(400);
    expect((await post({ writeToken: token, events: [{ role: 'tutor', text: 'x' }] })).status).toBe(400);
    expect((await post({ writeToken: token, events: [{ role: 'user' }] })).status).toBe(400);
    const many = Array.from({ length: 101 }, () => ({ role: 'user', text: 'x' }));
    expect((await post({ writeToken: token, events: many })).status).toBe(400);
    expect(appendTranscript).not.toHaveBeenCalled();
  });

  it('answers 500 when the store fails', async () => {
    use(fakeData(), fakeData({ voice: { appendTranscript: async () => { throw new Error('down'); } } }));
    const { POST } = await import('../session/transcript/route');
    const response = await POST(
      request('/api/voice/session/transcript', { writeToken: await writeToken('vs-1'), events: [{ role: 'user', text: 'x' }] }),
    );
    expect(response.status).toBe(500);
  });
});

describe('POST /api/voice/session/trace', () => {
  const at = '2026-12-09T19:22:05.000Z';

  it('keeps the instruction and the notes as the user of the write token', async () => {
    const saveTrace = vi.fn(async () => ({ notes: 1, dropped: 0 }));
    use(fakeData(), fakeData({ voice: { saveTrace } }));
    const { POST } = await import('../session/trace/route');
    const response = await POST(
      request('/api/voice/session/trace', {
        sessionId: 'vs-1',
        writeToken: await writeToken('vs-1'),
        setup: { persona: 'made-up', depth: 3 },
        instruction: 'A made-up instruction.',
        instructionHash: '0123456789abcdef',
        notes: [{ at, kind: 'agenda', text: 'A made-up note.' }],
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, notes: 1, dropped: 0 });
    expect(saveTrace.mock.calls[0]).toEqual([
      {
        session_id: 'vs-1',
        user_id: FAKE_USER.id,
        setup: { persona: 'made-up', depth: 3 },
        instruction: 'A made-up instruction.',
        instruction_hash: '0123456789abcdef',
        notes: [{ at, kind: 'agenda', text: 'A made-up note.' }],
      },
    ]);
  });

  it('refuses a request with no token, another session or nothing to store', async () => {
    const saveTrace = vi.fn(async () => ({ notes: 0, dropped: 0 }));
    use(fakeData(), fakeData({ voice: { saveTrace } }));
    const { POST } = await import('../session/trace/route');
    expect((await POST(request('/api/voice/session/trace', { instruction: 'x' }))).status).toBe(401);
    const token = await writeToken('vs-1');
    expect((await POST(request('/api/voice/session/trace', { sessionId: 'vs-2', writeToken: token, instruction: 'x' }))).status).toBe(400);
    expect((await POST(request('/api/voice/session/trace', { writeToken: token }))).status).toBe(400);
    expect(saveTrace).not.toHaveBeenCalled();
  });
});

describe('POST /api/voice/session/end', () => {
  const digestInput: DigestInput = {
    session: { section_id: 's-1', resource_id: 'lesson-a', session_type: 'teaching', started_at: '2026-12-01T10:00:00.000Z' },
    section: { section_title: 'Section one', resource_id: 'lesson-a' },
    lesson_sections: [{ id: 's-1', concept_id: 'c-one', section_title: 'Section one' }],
    transcripts: [
      { role: 'user', text: 'my made-up words about it', timestamp: '2026-12-01T10:00:01.000Z', client_seq: 1 },
      { role: 'model', text: 'a made-up reply', timestamp: '2026-12-01T10:00:02.000Z', client_seq: 2 },
    ],
  };

  function digestingService(overrides: Partial<DataAccess['voice']> = {}) {
    const voice = {
      end: vi.fn(async () => ({ digest: true })),
      claimDigest: vi.fn(async () => ({ attempts: 1 })),
      digestInput: vi.fn(async () => digestInput),
      saveDigest: vi.fn(async () => undefined),
      settleDigest: vi.fn(async () => undefined),
      ...overrides,
    };
    const tutorMemory = { replaceSessionEvidence: vi.fn(async () => ({ stored: 2, concepts: ['c-one'] })) };
    return { voice, tutorMemory, data: fakeData({ voice, tutorMemory }) };
  }

  it('closes with the token\'s user and sanitized diagnostics, then digests after the response', async () => {
    const service = digestingService();
    use(fakeData(), service.data);
    const { POST } = await import('../session/end/route');
    const response = await POST(
      request('/api/voice/session/end', {
        sessionId: 'vs-1',
        writeToken: await writeToken('vs-1'),
        diag: { stored: 2, _private: 1, endReason: 'user', events: [{ k: 'mic_click', t: 0 }], usage: { totalTokens: 10 } },
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(service.voice.end).toHaveBeenCalledWith({
      session_id: 'vs-1',
      user_id: FAKE_USER.id,
      diag: { counters: { stored: 2, endReason: 'user' }, events: [{ k: 'mic_click', t: 0 }], usage: { totalTokens: 10 } },
    });

    await afterResponse();
    expect(service.voice.claimDigest).toHaveBeenCalledWith('vs-1', FAKE_USER.id);
    expect(service.voice.saveDigest).toHaveBeenCalledWith('vs-1', FAKE_USER.id, 'A made-up summary.');
    expect(service.voice.settleDigest).toHaveBeenCalledWith('vs-1', FAKE_USER.id, 'done');
    // The evidence step: the rows of the session, sections resolved to ids.
    expect(service.tutorMemory.replaceSessionEvidence).toHaveBeenCalledTimes(1);
    const stored = service.tutorMemory.replaceSessionEvidence.mock.calls[0][0 as never] as unknown as {
      user_id: string; session_id: string; rows: Record<string, unknown>[];
    };
    expect(stored.user_id).toBe(FAKE_USER.id);
    expect(stored.session_id).toBe('vs-1');
    expect(stored.rows).toMatchObject([
      {
        resource_id: 'lesson-a', section_id: 's-1', concept_id: 'c-one', transcript_seq: 1, source: 'voice', kind: 'explained',
        verdict: 'correct', statement: 'explained a made-up idea', quote: 'my made-up words', at: '2026-12-01T10:00:01.000Z',
      },
      { kind: 'tutor_question', section_id: 's-1', quote: null, at: '2026-12-01T10:00:02.000Z' },
    ]);
    expect(stored.rows[0]).not.toHaveProperty('user_id');
    expect(stored.rows[0]).not.toHaveProperty('session_id');
  });

  it('a digest that fails goes back to pending, and to failed on the third attempt', async () => {
    const { generateConversationSummary } = await import('@/lib/voice/memory');
    vi.mocked(generateConversationSummary).mockResolvedValueOnce(null as never).mockResolvedValueOnce(null as never);
    const { POST } = await import('../session/end/route');
    for (const [attempts, status] of [[1, 'pending'], [3, 'failed']] as const) {
      const service = digestingService({ claimDigest: vi.fn(async () => ({ attempts })) });
      use(fakeData(), service.data);
      await POST(request('/api/voice/session/end', { sessionId: 'vs-1', writeToken: await writeToken('vs-1') }));
      await afterResponse();
      expect(service.voice.saveDigest).not.toHaveBeenCalled();
      expect(service.voice.settleDigest).toHaveBeenCalledWith('vs-1', FAKE_USER.id, status);
    }
  });

  it('runs no digest when the close asks for none, and falls back to the cookie session', async () => {
    const service = digestingService({ end: vi.fn(async () => ({ digest: false })) });
    use(fakeData(), service.data);
    const { POST } = await import('../session/end/route');
    // A token of another session is not this session's: the cookie decides.
    const response = await POST(request('/api/voice/session/end', { sessionId: 'vs-1', writeToken: await writeToken('vs-other', 'someone-else') }));
    expect(response.status).toBe(200);
    expect(service.voice.end).toHaveBeenCalledWith({ session_id: 'vs-1', user_id: FAKE_USER.id });
    await afterResponse();
    expect(service.voice.claimDigest).not.toHaveBeenCalled();
  });

  it('answers 400 without a session id or for a session that is not the user\'s, 401 with no one', async () => {
    const service = digestingService({ end: vi.fn(async () => { throw new Error('not_found'); }) });
    use(fakeData(), service.data);
    const { POST } = await import('../session/end/route');
    expect((await POST(request('/api/voice/session/end', {}))).status).toBe(400);
    expect((await POST(request('/api/voice/session/end', { sessionId: 'vs-1' }))).status).toBe(400);
    session.signedIn = false;
    expect((await POST(request('/api/voice/session/end', { sessionId: 'vs-1' }))).status).toBe(401);
  });
});

describe('GET /api/voice/session/context', () => {
  it('a section: summary, memory, drills and the lesson memory, in the keys of always', async () => {
    const sectionContext = vi.fn(async () => ({
      summary: 'A made-up summary.',
      memory: [memoryRow('c-one')],
      practices_english: true,
      lesson_memory: {
        evidence: [{
          id: 7, session_id: 'vs-1', section_id: 's-1', concept_id: 'c-one', kind: 'explained', verdict: 'correct',
          resolved: null, statement: 'a made-up statement', quote: null, at: '2026-12-01T10:00:00.000Z',
        }],
        preferences: [],
      },
    }));
    const recover = vi.fn(async () => ({ closed: ['vs-old'], digest: ['vs-old'] }));
    const claimDigest = vi.fn(async () => null);
    use(fakeData({ voice: { sectionContext } }), fakeData({ voice: { recover, claimDigest } }));
    const { GET } = await import('../session/context/route');
    const response = await GET(request('/api/voice/session/context?sectionId=s-1&resourceId=lesson-a&conceptIds=c-one,,c-two'), noParams);
    expect(sectionContext).toHaveBeenCalledWith({ section_id: 's-1', resource_id: 'lesson-a', concept_ids: ['c-one', 'c-two'] });
    expect(await response.json()).toEqual({
      summary: 'A made-up summary.',
      learnerMemory: [{
        conceptId: 'c-one', misconceptions: ['a made-up misconception'], strengths: [], escalationLevel: 'pump',
        analogies: [], openQuestions: ['a made-up question'], personalExamples: [], connectionsMade: [],
      }],
      practicesEnglish: true,
      lessonMemory: {
        evidence: [{
          sessionId: 'vs-1', sectionId: 's-1', conceptId: 'c-one', kind: 'explained', verdict: 'correct',
          resolved: null, statement: 'a made-up statement', quote: null, at: '2026-12-01T10:00:00.000Z',
        }],
        preferences: [],
      },
    });
    // Recovery runs after the response, as the server for this user.
    await afterResponse();
    expect(recover).toHaveBeenCalledWith(FAKE_USER.id, expect.any(Number));
    expect(claimDigest).toHaveBeenCalledWith('vs-old', FAKE_USER.id);
  });

  it('a section with nothing stored answers an empty object, and a failed recovery does not break it', async () => {
    const sectionContext = vi.fn(async () => ({ summary: null, memory: [], practices_english: false, lesson_memory: null }));
    use(fakeData({ voice: { sectionContext } }), fakeData({ voice: { recover: async () => { throw new Error('down'); } } }));
    const { GET } = await import('../session/context/route');
    const response = await GET(request('/api/voice/session/context?sectionId=s-1'), noParams);
    expect(sectionContext).toHaveBeenCalledWith({ section_id: 's-1', resource_id: null, concept_ids: [] });
    expect(await response.json()).toEqual({});
    await afterResponse();
  });

  it('an exploration: the resource and its links with name, definition and level', async () => {
    const explorationContext = vi.fn(async () => ({
      resource: { title: 'My article', type: 'article', summary: null, user_notes: null },
      links: [
        { extracted_concept_name: 'one-ish', relationship: 'relates', relevance_score: 0.5, explanation: null, concept_id: 'c-one' },
        { extracted_concept_name: 'gone', relationship: 'relates', relevance_score: 0.1, explanation: null, concept_id: 'c-gone' },
      ],
      concepts: [{ id: 'c-one', name: 'One', definition: 'One defined.', level: '2' as const }],
      memory: [],
    }));
    use(fakeData({ voice: { explorationContext } }));
    const { GET } = await import('../session/context/route');
    const response = await GET(request('/api/voice/session/context?userResourceId=ur-1'), noParams);
    expect(explorationContext).toHaveBeenCalledWith({ user_resource_id: 'ur-1', concept_ids: [] });
    expect(await response.json()).toEqual({
      resource: { title: 'My article', type: 'article', summary: null, user_notes: null },
      links: [
        {
          extracted_concept_name: 'one-ish', relationship: 'relates', relevance_score: 0.5, explanation: null, concept_id: 'c-one',
          conceptName: 'One', conceptDefinition: 'One defined.', masteryLevel: 2,
        },
        {
          extracted_concept_name: 'gone', relationship: 'relates', relevance_score: 0.1, explanation: null, concept_id: 'c-gone',
          conceptName: 'Unknown', conceptDefinition: '', masteryLevel: 0,
        },
      ],
    });
    expect(session.after).toEqual([]);
  });

  it('answers 400 without a section or a resource', async () => {
    const { GET } = await import('../session/context/route');
    expect((await GET(request('/api/voice/session/context'), noParams)).status).toBe(400);
  });
});

describe('GET /api/voice/practice-result', () => {
  it('answers the last result, or null', async () => {
    const practiceResult = vi.fn(async () => ({ practice_result: { overallScore: 80 }, ended_at: '2026-12-01T10:00:00.000Z' }));
    use(fakeData({ voice: { practiceResult } }));
    const { GET } = await import('../practice-result/route');
    const response = await GET(request('/api/voice/practice-result?resourceId=lesson-a'), noParams);
    expect(practiceResult).toHaveBeenCalledWith('lesson-a');
    expect(await response.json()).toEqual({ practiceResult: { overallScore: 80 }, completedAt: '2026-12-01T10:00:00.000Z' });

    use(fakeData({ voice: { practiceResult: async () => null } }));
    expect(await (await GET(request('/api/voice/practice-result?resourceId=lesson-a'), noParams)).json()).toEqual({ practiceResult: null });
  });

  it('answers 400 without a resource or when the read fails', async () => {
    use(fakeData({ voice: { practiceResult: async () => { throw new Error('down'); } } }));
    const { GET } = await import('../practice-result/route');
    expect((await GET(request('/api/voice/practice-result'), noParams)).status).toBe(400);
    expect((await GET(request('/api/voice/practice-result?resourceId=lesson-a'), noParams)).status).toBe(400);
  });
});

describe('GET /api/voice/freeform/context', () => {
  it('answers progress, activity, memory and open questions with the names resolved', async () => {
    const entry = (overrides: Record<string, unknown>) => ({
      id: 'l', user_id: FAKE_USER.id, resource_id: null, user_resource_id: null, event_type: 'read',
      concepts_touched: null, notes: null, metadata: null, created_at: '2026-12-01T10:00:00.000Z', ...overrides,
    });
    const freeformContext = vi.fn(async () => ({
      progress: [{ concept_id: 'c-one', level: '2' as const }, { concept_id: 'c-gone', level: '1' as const }],
      activity: [
        entry({ resource_id: 'lesson-a', concepts_touched: ['c-one', 'c-raw'] }),
        entry({ user_resource_id: 'ur-1', event_type: 'added' }),
        entry({ resource_id: 'hidden' }),
        entry({}),
      ],
      memory: [memoryRow('c-one'), memoryRow('c-two', { open_questions: [''] })],
      concepts: [{ id: 'c-one', name: 'One', phase: '3' }],
      resources: [{ id: 'lesson-a', title: 'Lesson A' }],
      user_resources: [{ id: 'ur-1', title: 'My article', type: 'article' }],
    }));
    use(fakeData({ voice: { freeformContext } }));
    const { GET } = await import('../freeform/context/route');
    const json = await (await GET(request('/api/voice/freeform/context'), noParams)).json();
    expect(Object.keys(json).sort()).toEqual(['conceptProgress', 'learnerMemory', 'openQuestions', 'recentActivity']);
    expect(json.conceptProgress).toEqual([
      { conceptId: 'c-one', conceptName: 'One', level: 2, phase: 3 },
      { conceptId: 'c-gone', conceptName: 'c-gone', level: 1, phase: 0 },
    ]);
    expect(json.recentActivity).toEqual([
      { title: 'Lesson A', type: 'read', date: 'Dec 1', concepts: ['One', 'c-raw'] },
      { title: 'My article', type: 'article', date: 'Dec 1', concepts: [] },
      { title: 'Unknown', type: 'read', date: 'Dec 1', concepts: [] },
      { title: 'Activity', type: 'read', date: 'Dec 1', concepts: [] },
    ]);
    expect(json.learnerMemory.map((m: { conceptId: string }) => m.conceptId)).toEqual(['c-one', 'c-two']);
    expect(json.openQuestions).toEqual(['a made-up question']);
  });
});
