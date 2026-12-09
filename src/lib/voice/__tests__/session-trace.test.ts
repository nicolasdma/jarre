import { describe, expect, it } from 'vitest';
import { renderSessionTrace, type SessionTraceInput } from '../session-trace';

const at = (s: number) => new Date(Date.parse('2026-12-09T19:22:00.000Z') + s * 1000).toISOString();

/** The shape of 836f99c5: a guided Level 3 interview, a socket closed at ten minutes, a refused closing. */
const call: SessionTraceInput = {
  session: {
    id: '836f99c5',
    session_type: 'practice',
    resource_id: 'josda',
    started_at: at(0),
    ended_at: at(698),
    duration_seconds: 698,
    turn_count: 4,
    client_diag: {
      counters: {
        endReason: 'disconnect',
        userFragments: 13,
        modelFragments: 134,
        persona: 'josh',
        style: 'guided',
        depth: 3,
        promptVersion: 'interview-2026-12-09-agenda/guided',
        instructionHash: '0123456789abcdef',
        model: 'gemini-3.8-live',
        agenda: 'agenda-1',
        micSampleRate: 48000,
      },
      events: [
        { k: 'mic_click', t: 0 },
        { k: 'session_started', t: 900 },
        { k: 'first_audio', t: 4000, after: 'opener' },
        { k: 'agenda_move', t: 13_900, q: 2, move: 'follow_up', why: 'opened_topic', asked: 1, followUps: 0 },
        { k: 'socket_close', t: 600_900, code: 1011, reason: 'The service is currently unavailable', retry: true },
        { k: 'reconnected', t: 602_400, how: 'fresh' },
        { k: 'end_refused', t: 640_900, answers: 9, questions: 12 },
        { k: 'lang_lost', t: 650_900, lines: 1 },
      ],
      usage: { promptTokens: 412_000, maxPrompt: 21_500, reports: 31 },
    },
  },
  transcripts: [
    { role: 'user', text: "Hi, I'm ready.", timestamp: at(2), client_seq: 0 },
    { role: 'model', text: 'Hi, I am Josh.  Tell me about a feature you shipped end to end?', timestamp: at(5), client_seq: 1 },
    { role: 'user', text: 'I built the tenant isolation with row level security.', timestamp: at(20), client_seq: 2 },
    { role: 'model', text: 'You said row level security. How do you set the state within the transaction?', timestamp: at(60), client_seq: 3 },
  ],
  reports: [
    {
      created_at: at(720),
      style: 'guided',
      persona_id: 'josh',
      depth: 3,
      prompt_version: 'interview-report-5',
      model: 'deepseek-chat',
      reading: {
        turns: [
          { turn: 1, line: 1, kind: 'question', topic: 'feature end to end', key: { question: { id: 'end-to-end' }, match: 'same_question' }, scored: true },
          { turn: 2, line: 3, kind: 'question', topic: 'RLS and the pool', key: null, scored: false },
        ],
      },
      report: { total: 2, max: 3, questions: [{ turn: 1, score: 2 }] },
    },
  ],
};

describe('session trace', () => {
  const text = renderSessionTrace(call);
  const lines = text.split('\n');

  it('opens with what was chosen, what the client counted and the score', () => {
    expect(lines[0]).toBe('Session  836f99c5 · practice · resource josda');
    expect(lines[1]).toContain('11 min 38 s · 4 stored lines');
    expect(lines[2]).toBe('Setup    persona=josh style=guided depth=3 promptVersion=interview-2026-12-09-agenda/guided instructionHash=0123456789abcdef model=gemini-3.8-live agenda=agenda-1');
    expect(lines[3]).toBe('Client   endReason=disconnect userFragments=13 modelFragments=134 micSampleRate=48000');
    expect(lines[4]).toBe('Tokens   promptTokens=412000 maxPrompt=21500 reports=31');
    expect(lines[5]).toBe('Report   2/3 · guided · josh · depth 3 · interview-report-5 · deepseek-chat');
  });

  it('puts the words and what the runtime did on one clock, tied at the moment the session row was created', () => {
    const body = lines.slice(7);
    expect(body).toEqual([
      '00:00  · mic_click',
      '00:00  · session_started',
      "00:02  YOU  Hi, I'm ready.",
      '00:05  JOSH [#1 question · feature end to end · key end-to-end (same_question) · score 2/3]  Hi, I am Josh. Tell me about a feature you shipped end to end?',
      '00:13  → agenda   q=2 move=follow_up why=opened_topic asked=1 followUps=0',
      '00:20  YOU  I built the tenant isolation with row level security.',
      '01:00  JOSH [#2 question · RLS and the pool · not scored]  You said row level security. How do you set the state within the transaction?',
      '10:00  · socket_close  code=1011 reason=The service is currently unavailable retry=true',
      '10:02  · reconnected  how=fresh',
      '10:40  · end_refused  answers=9 questions=12',
      '10:50  · lang_lost  lines=1',
      '(1 per-turn events hidden: --verbose shows them)',
    ]);
  });

  it('shows the per-turn events when asked', () => {
    const verbose = renderSessionTrace(call, { verbose: true });
    expect(verbose).toContain('00:03  · first_audio  after=opener');
    expect(verbose).not.toContain('hidden');
  });

  it('a session with nothing stored still prints: no diagnostics, no report, not closed', () => {
    const bare = renderSessionTrace({
      session: { ...call.session, ended_at: null, duration_seconds: null, turn_count: null, client_diag: null },
      transcripts: call.transcripts.slice(0, 2),
      reports: [],
    });
    expect(bare).toContain('(not closed)');
    expect(bare).toContain('Setup    (nothing stored');
    expect(bare).toContain('Client   (no client diagnostics)');
    expect(bare).toContain('00:05  TUTOR  Hi, I am Josh.');
    expect(bare).not.toContain('Report');
  });
  it('shows what the page told the model: each note in its place, whole when asked, and the instruction', () => {
    const told: SessionTraceInput = {
      ...call,
      trace: {
        setup: {},
        instruction: '# Who you are\nYou play Josh.',
        instruction_hash: '0123456789abcdef',
        notes: [{ at: at(13), kind: 'agenda', text: "[Interviewer's private note]\nQuestions asked: 1 of 12.\nFOLLOW UP on that answer." }],
        notes_dropped: 0,
      },
    };
    const short = renderSessionTrace(told);
    expect(short).toContain('Told     1 context notes · instruction 28 chars · hash 0123456789abcdef');
    expect(short).toContain("00:13  » note agenda  [Interviewer's private note] Questions asked: 1 of 12. FOLLOW UP on that answer.");
    expect(short).not.toContain('system instruction');
    const whole = renderSessionTrace(told, { notes: true, instruction: true });
    expect(whole).toContain('00:13  » note agenda\n         | [Interviewer\'s private note]\n         | Questions asked: 1 of 12.\n         | FOLLOW UP on that answer.');
    expect(whole.endsWith('---- system instruction ----\n# Who you are\nYou play Josh.')).toBe(true);
  });
});
