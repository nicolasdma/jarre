import { describe, expect, it } from 'vitest';
import { agendaConfig, askedQuestions, moveDiag, planMove, type AgendaConfig, type PlannedMove } from '../agenda';
import { resolveInterviewSetup } from '../personas';

type Line = { role: 'user' | 'model'; text: string };
const asks = (text: string): Line => ({ role: 'model', text });
const says = (text: string): Line => ({ role: 'user', text });

const LONG =
  'I built it end to end: the schema in Postgres with row level security on every table, the API routes that check the tenant, the React screens, and the deploy, and when the pool reused a connection I had to reset the tenant setting inside the transaction so the next request did not see it.';
const SHORT = 'I used it on the last project for the main flows.';

const config = (depth: 1 | 2 | 3, gaps: string[] = ['AWS']): AgendaConfig => ({
  depth,
  questions: depth === 1 ? 6 : depth === 2 ? 10 : 12,
  curveballs: depth === 1 ? 1 : depth === 2 ? 2 : 4,
  topics: [
    { id: 'rls', label: 'multi-tenant Postgres', terms: ['postgres', 'tenant', 'security'] },
    { id: 'queues', label: 'retries and queues', terms: ['retries', 'idempotency', 'queues'] },
    { id: 'tests', label: 'testing', terms: ['tests', 'testing'] },
  ],
  gaps: gaps.map((g) => ({ id: `gap.${g.toLowerCase()}`, label: g, terms: [g] })),
});

/**
 * Run a call: the interviewer asks `questions[i]`, the agenda plans, the
 * candidate answers `answers[i]`. Returns the moves in the order planned.
 */
function run(cfg: AgendaConfig, turns: { ask: string; answer: string }[]): PlannedMove[] {
  const transcript: Line[] = [];
  const planned: PlannedMove[] = [];
  for (const t of turns) {
    transcript.push(asks(t.ask));
    const move = planMove(cfg, transcript, planned);
    if (move) planned.push(move);
    transcript.push(says(t.answer));
  }
  return planned;
}

/** The interviewer does what the note says: the question text follows the planned move. */
function obedient(cfg: AgendaConfig, count: number, answer: (q: number, move: string) => string): PlannedMove[] {
  const transcript: Line[] = [];
  const planned: PlannedMove[] = [];
  for (let q = 1; q <= count; q++) {
    const mine = planned.find((p) => p.forQuestion === q);
    const gap = cfg.gaps.find((g) => g.id === mine?.target);
    const text =
      mine?.move === 'gap' || mine?.move === 'return_to_gap'
        ? `And what have you run on ${gap?.label}?`
        : mine?.move === 'follow_up'
          ? 'You said the pool reused a connection. What happens then?'
          : `Question ${q}: how did that go?`;
    transcript.push(asks(text));
    const move = planMove(cfg, transcript, planned);
    if (move) planned.push(move);
    transcript.push(says(answer(q, mine?.move ?? 'new_topic')));
  }
  return planned;
}

const digging = (moves: PlannedMove[]) => moves.filter((m) => m.move === 'follow_up' || m.move === 'return_to_gap').length;

describe('interview agenda', () => {
  it('reads the questions and their answers from the transcript; a line with no question is not one', () => {
    const asked = askedQuestions([asks('Hi, thanks for joining.'), says('Hi!'), asks('Tell me about you?'), says('I build products.'), says('Full stack.'), asks('Okay.'), asks('Why Postgres?')]);
    expect(asked.map((q) => q.answer)).toEqual(['I build products. Full stack.', null]);
  });

  it('plans nothing when the last line is not a question, the candidate is already answering, or the question has its move', () => {
    const cfg = config(3);
    expect(planMove(cfg, [asks('Thanks, that is all from me.')], [])).toBeNull();
    expect(planMove(cfg, [asks('Tell me about you?'), says('Sure, I')], [])).toBeNull();
    const first = planMove(cfg, [asks('Tell me about you?')], []);
    expect(first?.forQuestion).toBe(2);
    expect(planMove(cfg, [asks('Tell me about you?')], [first as PlannedMove])).toBeNull();
  });

  it('Level 3 digs: 2026-12-09 it asked eleven questions with one follow-up; with the agenda at least five of twelve dig', () => {
    const moves = obedient(config(3), 12, () => LONG);
    expect(moves).toHaveLength(12);
    expect(digging(moves)).toBeGreaterThanOrEqual(5);
    // Every new topic gets its follow-up before the interview moves on.
    for (const m of moves.filter((x) => x.move === 'new_topic' || x.move === 'curveball' || x.move === 'gap')) {
      const next = moves.find((x) => x.forQuestion === m.forQuestion + 1);
      if (next && next.move !== 'close') expect(next.move).toBe('follow_up');
    }
    expect(moves.at(-1)?.move).toBe('close');
  });

  it('Level 3 takes a second follow-up only on an answer with material', () => {
    const long = run(config(3, []), [{ ask: 'Tell me about a feature you shipped?', answer: LONG }, { ask: 'You said the pool. Why?', answer: SHORT }]);
    expect(long.map((m) => [m.move, m.why])).toEqual([['follow_up', 'opened_topic'], ['follow_up', 'long_answer']]);
    const short = run(config(3, []), [{ ask: 'Tell me about a feature you shipped?', answer: SHORT }, { ask: 'Which flows?', answer: SHORT }]);
    expect(short[1].move).not.toBe('follow_up');
  });

  it('Level 2 follows up once per topic, Level 1 never plans a follow-up', () => {
    const two = obedient(config(2), 10, () => LONG);
    expect(two.filter((m) => m.why === 'long_answer')).toHaveLength(0);
    expect(digging(two)).toBeGreaterThanOrEqual(4);
    const one = obedient(config(1), 6, () => LONG);
    expect(digging(one)).toBe(0);
    expect(one.filter((m) => m.move === 'curveball')).toHaveLength(1);
  });

  it('opens the gap the call has not touched, and stays on it with its own follow-up', () => {
    const moves = obedient(config(3), 10, () => LONG);
    const gap = moves.find((m) => m.move === 'gap');
    expect(gap?.target).toBe('gap.aws');
    expect(gap?.note).toContain('open AWS');
    const stay = moves.find((m) => m.forQuestion === (gap?.forQuestion ?? 0) + 1);
    expect([stay?.move, stay?.why, stay?.target]).toEqual(['follow_up', 'opened_gap', 'gap.aws']);
    expect(stay?.note).toContain('the nearest thing they have run');
  });

  it('comes back to a gap the candidate went around (836f99c5: AWS was asked once and left), once, never twice in a row', () => {
    const moves = run(config(3), [
      { ask: 'Tell me about you?', answer: LONG },
      { ask: 'You said the pool. Why?', answer: SHORT },
      { ask: 'How do you deploy: Docker, ECS, Lambda on AWS?', answer: 'Well, I think deployment is important and I always care about the pipeline and the team process.' },
      { ask: 'And the pipeline, what does it run?', answer: 'It runs the checks and then it ships, basically, so yeah.' },
      { ask: 'How do you work in code that is not yours?', answer: LONG },
      { ask: 'What about testing?', answer: SHORT },
    ]);
    const back = moves.filter((m) => m.move === 'return_to_gap');
    expect(back).toHaveLength(1);
    expect(back[0].target).toBe('gap.aws');
    expect(back[0].why).toBe('gap_dodged');
    expect(back[0].note).toContain('COME BACK to AWS');
    // Planned once the follow-up on the gap was also answered around it.
    expect(back[0].forQuestion).toBe(5);
  });

  it('an honest "I have not" or an answer that names the gap is not a dodge', () => {
    for (const answer of ["I haven't run ECS in production; I deployed on Vercel and Supabase.", 'On AWS I used Lambda and S3 for the PDF pipeline.']) {
      const moves = run(config(3), [
        { ask: 'Tell me about you?', answer: LONG },
        { ask: 'Why?', answer: SHORT },
        { ask: 'What have you run on AWS?', answer },
        { ask: 'And then?', answer: SHORT },
        { ask: 'Next thing?', answer: SHORT },
      ]);
      expect(moves.some((m) => m.move === 'return_to_gap')).toBe(false);
    }
  });

  it('spends at most two extra questions on a dodged gap, then closes', () => {
    const cfg = { ...config(1), questions: 3, curveballs: 0 };
    const deep = { ...cfg, depth: 3 as const };
    const turns = [
      { ask: 'Tell me about you?', answer: SHORT },
      { ask: 'What have you run on AWS?', answer: 'I care a lot about infrastructure in general, it matters.' },
      { ask: 'Meaning what?', answer: 'Meaning it has to be solid, you know.' },
      { ask: 'Okay, and on AWS specifically?', answer: 'It is a big platform with many services.' },
      { ask: 'Right. Anything else?', answer: SHORT },
    ];
    expect(run(cfg, turns).at(-1)?.move).toBe('close');
    const moves = run(deep, turns);
    expect(moves.filter((m) => m.move === 'return_to_gap').length).toBe(1);
    expect(moves.at(-1)?.move).toBe('close');
  });

  it('a note is a move with its facts: private, with the count, and it leaves the vague answer to the interviewer', () => {
    const [first] = run(config(3), [{ ask: 'Tell me about you?', answer: LONG }]);
    expect(first.note).toContain('never read aloud');
    expect(first.note).toContain('Questions asked: 1 of 12. Follow-ups so far: 0.');
    expect(first.note).toContain('FOLLOW UP on that answer');
    expect(first.note).toContain('press on it instead');
    // Never a line to say.
    expect(first.note).not.toMatch(/"[^"]+\?"/);
    const moves = obedient(config(3, []), 12, () => SHORT);
    const fresh = moves.find((m) => m.move === 'new_topic');
    expect(fresh?.note).toContain('Not touched yet: multi-tenant Postgres, retries and queues, testing');
  });

  it('keeps codes and counts for the timeline, never the note', () => {
    const [first] = run(config(3), [{ ask: 'Tell me about you?', answer: LONG }]);
    expect(moveDiag(first)).toEqual({ q: 2, move: 'follow_up', why: 'opened_topic', asked: 1, followUps: 0, curveballs: 0, gapReturns: 0 });
  });

  it('builds its config from the lesson: the bank as topics, the gaps with what the recognizer writes for them', () => {
    const setup = resolveInterviewSetup(
      {
        key_terms: [{ term: 'ECS', heard_as: ['easy s'] }],
        questions: [{ id: 'rls', kind: 'core', ask: 'How do you isolate tenants in Postgres?', tests: 'row-level-security', key_points: ['policies'] }],
        learner: { facts: [], gaps: [{ id: 'gap.ecs', name: 'ECS' }] },
      },
      { depth: 3 },
    );
    const cfg = agendaConfig(setup);
    expect(cfg.questions).toBe(12);
    expect(cfg.curveballs).toBe(setup.curveballCount);
    expect(cfg.gaps).toEqual([{ id: 'gap.ecs', label: 'ECS', terms: ['ECS', 'easy s'] }]);
    expect(cfg.topics[0].terms).toEqual(expect.arrayContaining(['isolate', 'tenants', 'postgres', 'security']));
  });
});

describe('the note and the prompt speak of the same thing', () => {
  it('every note opens with the words the guided prompt tells the interviewer to expect', async () => {
    const { buildInterviewSession } = await import('../../llm/voice-tutor-session');
    const setup = resolveInterviewSetup({ learner: { facts: [], gaps: [{ id: 'gap.aws', name: 'AWS' }] } }, { depth: 3, style: 'guided' });
    const { instruction } = buildInterviewSession({ lesson: { title: 'Job', sections: [{ title: 'Role', content: 'A full-stack role.' }] }, setup, random: () => 0 });
    const move = planMove(agendaConfig(setup), [asks('Tell me about you?')], []);
    const head = (move?.note ?? '').split(' · ')[0];
    expect(head).toBe("[Interviewer's private note");
    expect(instruction).toContain(head);
  });
});
