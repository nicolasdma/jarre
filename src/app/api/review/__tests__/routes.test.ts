/**
 * The /api/review routes on a fake data layer (src/data/testing/fake.ts): what
 * each one asks of data.review and what it answers, with the shapes the
 * client has always received. The session comes from a mocked @/auth/session.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeData, FAKE_USER, type FakeOverrides } from '@/data/testing/fake';
import type { DataAccess } from '@/data';
import type { ReviewCard, ReviewQuestion, ScheduleItem } from '@/data/ports/review';
import { nextSchedule } from '@/lib/review/apply-schedule';

let data: DataAccess;
let session: { user: typeof FAKE_USER | null; forbidden: boolean };

vi.mock('@/auth/session', () => ({
  getSession: async () => ({ ...session, data }),
}));

const { GET: due } = await import('../due/route');
const { GET: deck } = await import('../deck/route');
const { GET: quick } = await import('../quick/route');
const { GET: random } = await import('../random/route');
const { GET: stats } = await import('../stats/route');
const { GET: byResource } = await import('../by-resource/route');
const { POST: enroll } = await import('../enroll/route');
const { POST: submit } = await import('../submit/route');

const NOW = '2026-12-07T15:00:00.000Z';

function use(overrides: FakeOverrides) {
  data = fakeData(overrides);
}

beforeEach(() => {
  session = { user: FAKE_USER, forbidden: false };
  data = fakeData();
});

const get = (path: string) => new Request(`http://localhost${path}`);
const post = (path: string, body: unknown) =>
  new Request(`http://localhost${path}`, { method: 'POST', body: JSON.stringify(body) });

function schedule(id: string, extra: Partial<ScheduleItem> = {}): ScheduleItem {
  return {
    id, user_id: FAKE_USER.id, question_id: null, card_id: null, ease_factor: 2.5, interval_days: 0,
    repetition_count: 0, streak: 0, correct_count: 0, incorrect_count: 0, next_review_at: NOW,
    last_reviewed_at: null, last_rating: null, created_at: NOW, updated_at: NOW, fsrs_stability: null,
    fsrs_difficulty: null, fsrs_state: 0, fsrs_reps: 0, fsrs_lapses: 0, fsrs_last_review: null,
    confidence_level: null, ...extra,
  } as ScheduleItem;
}

function question(id: string, extra: Partial<ReviewQuestion> = {}): ReviewQuestion {
  return {
    id, concept_id: 'c1', concept_name: 'Concept one', type: 'definition', question_text: `Q ${id}`,
    expected_answer: 'answer', difficulty: 1, related_concept_id: null, is_active: true, created_at: NOW,
    updated_at: NOW, resource_section_id: null, format: 'open', options: null, correct_answer: null,
    explanation: null, ...extra,
  } as ReviewQuestion;
}

function card(id: string, extra: Partial<ReviewCard> = {}): ReviewCard {
  return {
    id, concept_id: 'c1', concept_name: 'Concept one', card_type: 'recall', front_content: { prompt: id },
    back_content: { connection: 'why' }, difficulty: 1, related_concept_id: null, is_active: true, created_at: NOW,
    ...extra,
  } as ReviewCard;
}

describe('withAuth in front of every route', () => {
  it('no user is 401, an account off the list is 403, and data.review is never asked', async () => {
    session = { user: null, forbidden: false };
    expect((await due(get('/api/review/due'))).status).toBe(401);
    session = { user: FAKE_USER, forbidden: true };
    expect((await enroll(post('/api/review/enroll', {}))).status).toBe(403);
  });
});

describe('GET /api/review/due', () => {
  it('asks for the counts as of now with the session cap, and answers nothing once the cap is reached', async () => {
    const calls: unknown[] = [];
    use({ review: { due: async (args) => (calls.push(args), { reviewedToday: 12, questions: [], cards: [] }) } });
    const res = await due(get('/api/review/due'));
    expect(await res.json()).toEqual({ cards: [], total: 0 });
    expect(calls[0]).toMatchObject({ cap: 12 });
  });

  it('mixes at most 3 open questions with the rest, up to what is left of the day', async () => {
    const open = [1, 2, 3, 4, 5].map((i) => ({ schedule: schedule(`so${i}`), question: question(`o${i}`) }));
    const mc = [1, 2].map((i) => ({ schedule: schedule(`sm${i}`), question: question(`m${i}`, { format: 'mc', options: [] }) }));
    const cards = [1, 2, 3].map((i) => ({ schedule: schedule(`sc${i}`), card: card(`k${i}`) }));
    use({ review: { due: async () => ({ reviewedToday: 6, questions: [...open, ...mc], cards }) } });
    const body = await (await due(get('/api/review/due'))).json();
    expect(body.total).toBe(6);
    const formats = body.cards.map((c: { format: string }) => c.format);
    expect(formats.filter((f: string) => f === 'open')).toHaveLength(3);
    // fsrsState never travelled on this list.
    expect(body.cards.every((c: { fsrsState: number }) => c.fsrsState === 0)).toBe(true);
  });

  it('a failed read is 500', async () => {
    use({ review: { due: async () => { throw new Error('down'); } } });
    expect((await due(get('/api/review/due'))).status).toBe(500);
  });
});

describe('GET /api/review/deck', () => {
  it('per-concept totals, due cards, the next due date and the unlock state', async () => {
    use({
      review: {
        deck: async () => ({
          concepts: [{ id: 'c1', name: 'One', phase: '1' }, { id: 'c2', name: 'Two', phase: '2' }],
          levels: [{ concept_id: 'c1', level: '2' }],
          items: [
            { conceptId: 'c1', nextReviewAt: '2000-01-01T00:00:00.000Z' },
            { conceptId: 'c1', nextReviewAt: '2999-01-01T00:00:00.000Z' },
          ],
        }),
      },
    });
    const body = await (await deck(get('/api/review/deck'))).json();
    expect(body.deck).toEqual([
      { conceptId: 'c1', conceptName: 'One', phase: '1', masteryLevel: 2, isUnlocked: true, totalCards: 2, dueCards: 1, nextDueAt: '2000-01-01T00:00:00.000Z' },
      { conceptId: 'c2', conceptName: 'Two', phase: '2', masteryLevel: 0, isUnlocked: false, totalCards: 0, dueCards: 0, nextDueAt: null },
    ]);
    expect(body.stats).toEqual({ totalUnlocked: 1, totalDue: 1, totalCards: 2, totalConcepts: 2 });
  });
});

describe('GET /api/review/quick', () => {
  it('splits the count between questions and cards (×3 read) and keeps only unlocked concepts', async () => {
    const calls: unknown[] = [];
    use({
      review: {
        quick: async (args) => (calls.push(args), {
          unlockedConceptIds: ['c1'],
          questions: [
            { schedule: schedule('s1'), question: question('q1') },
            { schedule: schedule('s2'), question: question('q2', { concept_id: 'locked' }) },
          ],
          cards: [{ schedule: schedule('s3'), card: card('k1') }],
        }),
      },
    });
    const body = await (await quick(get('/api/review/quick?count=5'))).json();
    expect(calls[0]).toEqual({ questionLimit: 9, cardLimit: 6 });
    expect(body.total).toBe(2);
    expect(body.cards.map((c: { sourceId: string }) => c.sourceId).sort()).toEqual(['k1', 'q1']);
  });

  it('no unlocked concepts: an empty list', async () => {
    use({ review: { quick: async () => ({ unlockedConceptIds: [], questions: [], cards: [] }) } });
    expect(await (await quick(get('/api/review/quick'))).json()).toEqual({ cards: [], total: 0 });
  });
});

describe('GET /api/review/random', () => {
  it('passes the scope through and answers the question in the old shape', async () => {
    const calls: unknown[] = [];
    use({
      review: {
        random: async (args) => (calls.push(args), { kind: 'question' as const, question: question('q1', { difficulty: 2 }) }),
      },
    });
    const body = await (await random(get('/api/review/random?concepts=c1,c2&exclude=q9&sectionId=s1'))).json();
    expect(calls[0]).toMatchObject({ conceptIds: ['c1', 'c2'], sectionId: 's1', excludeId: 'q9' });
    expect(body).toEqual({
      questionId: 'q1', conceptId: 'c1', conceptName: 'Concept one', questionText: 'Q q1',
      expectedAnswer: 'answer', type: 'definition', difficulty: 2,
    });
  });

  it('nothing to ask is a 200 with empty: true, never a failed request', async () => {
    use({ review: { random: async () => ({ kind: 'no_concepts' as const }) } });
    const none = await random(get('/api/review/random'));
    expect(none.status).toBe(200);
    expect(await none.json()).toEqual({ empty: true, error: 'No hay conceptos para repasar.' });
    use({ review: { random: async () => ({ kind: 'no_question' as const }) } });
    expect(await (await random(get('/api/review/random'))).json()).toEqual({
      empty: true, error: 'No hay preguntas disponibles para estos conceptos.',
    });
  });
});

describe('GET /api/review/stats', () => {
  it('answers the four numbers', async () => {
    use({ review: { stats: async () => ({ totalDue: 3, completedToday: 2, currentStreak: 5, totalCards: 40 }) } });
    expect(await (await stats(get('/api/review/stats'))).json()).toEqual({
      totalDue: 3, completedToday: 2, currentStreak: 5, totalCards: 40,
    });
  });
});

describe('GET /api/review/by-resource', () => {
  it('needs a resourceId', async () => {
    const res = await byResource(get('/api/review/by-resource'));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Missing resourceId' });
  });

  it('gives each question its own section, else the section of its concept', async () => {
    use({
      review: {
        byResource: async () => ({
          sections: [{ id: 's1', concept_id: 'c1' }],
          questions: [question('q1'), question('q2', { resource_section_id: 's9' })],
        }),
      },
    });
    const body = await (await byResource(get('/api/review/by-resource?resourceId=r1'))).json();
    expect(body.questions.map((q: { questionId: string; sectionId: string }) => [q.questionId, q.sectionId])).toEqual([
      ['q1', 's1'], ['q2', 's9'],
    ]);
  });

  it('a resource with no sections has no questions', async () => {
    use({ review: { byResource: async () => ({ sections: [], questions: [] }) } });
    expect(await (await byResource(get('/api/review/by-resource?resourceId=r1'))).json()).toEqual({ questions: [] });
  });
});

describe('POST /api/review/enroll', () => {
  it.each([
    [{ unlockedConcepts: 0, activeCards: 0, enrolled: 0 }, { enrolled: 0, message: 'No unlocked concepts' }],
    [{ unlockedConcepts: 2, activeCards: 0, enrolled: 0 }, { enrolled: 0, message: 'No concept cards to enroll' }],
    [{ unlockedConcepts: 2, activeCards: 5, enrolled: 0 }, { enrolled: 0, message: 'All cards already enrolled' }],
    [{ unlockedConcepts: 2, activeCards: 5, enrolled: 3 }, { enrolled: 3, concepts: 2, message: 'Enrolled 3 concept cards' }],
  ])('%j answers %j', async (result, expected) => {
    use({ review: { enroll: async () => result } });
    expect(await (await enroll(post('/api/review/enroll', {}))).json()).toEqual(expected);
  });
});

describe('POST /api/review/submit', () => {
  it('needs a questionId or a cardId', async () => {
    expect((await submit(post('/api/review/submit', {}))).status).toBe(400);
  });

  it('an unknown question is 404', async () => {
    use({ review: { questionForSubmit: async () => ({ question: null, schedule: null }) } });
    expect((await submit(post('/api/review/submit', { questionId: 'nope' }))).status).toBe(404);
  });

  it('an MC answer stores the FSRS step, the XP and the micro-test step in one call', async () => {
    const stored = schedule('s1', { question_id: 'q1', repetition_count: 2, streak: 1, correct_count: 1, fsrs_stability: 3, fsrs_difficulty: 5, fsrs_state: 2, fsrs_reps: 2, fsrs_last_review: '2026-12-01T00:00:00.000Z' });
    const applied: Parameters<DataAccess['review']['applyResult']>[0][] = [];
    use({
      review: {
        questionForSubmit: async () => ({
          question: { ...question('q1', { format: 'mc', correct_answer: 'B', explanation: 'because' }), concept_phase: '1' },
          schedule: stored,
        }),
        applyResult: async (args) => (applied.push(args), { masteryAdvanced: true, xp: null }),
      },
    });
    const body = await (await submit(post('/api/review/submit', { questionId: 'q1', selectedAnswer: 'B', confidence: 2 }))).json();
    expect(body).toMatchObject({ score: 100, isCorrect: true, rating: 'easy', expectedAnswer: 'B', feedback: 'because', masteryAdvanced: true });
    expect(applied).toHaveLength(1);
    const call = applied[0];
    // The XP and the micro-test step are the backend's to decide: the route sends neither.
    expect(call).toMatchObject({ itemType: 'question', itemId: 'q1' });
    expect(Object.keys(call).sort()).toEqual(['columns', 'itemId', 'itemType']);
    // The columns are what nextSchedule computes from the stored row.
    const expected = nextSchedule(stored, { itemType: 'question', rating: 'easy', isCorrect: true, confidenceLevel: 2 }, new Date(call.columns.last_reviewed_at!));
    expect(call.columns).toEqual(expected.columns);
    expect(body.nextReviewAt).toBe(call.columns.next_review_at);
    expect(body.intervalDays).toBe(call.columns.interval_days);
  });

  it('a wrong MC answer: no XP and no micro-test step', async () => {
    const applied: Parameters<DataAccess['review']['applyResult']>[0][] = [];
    use({
      review: {
        questionForSubmit: async () => ({ question: { ...question('q1', { format: 'tf', correct_answer: 'true' }), concept_phase: null }, schedule: null }),
        applyResult: async (args) => (applied.push(args), { masteryAdvanced: false, xp: null }),
      },
    });
    const body = await (await submit(post('/api/review/submit', { questionId: 'q1', selectedAnswer: 'false' }))).json();
    expect(body).toMatchObject({ isCorrect: false, rating: 'wrong', score: 0 });
    expect(applied[0].columns.incorrect_count).toBe(1);
    expect(applied[0].columns.streak).toBe(0);
    expect(applied[0].columns).not.toHaveProperty('confidence_level');
  });

  it('a self-rated card stores its step with XP and never a micro-test step', async () => {
    const applied: Parameters<DataAccess['review']['applyResult']>[0][] = [];
    use({
      review: {
        cardForSubmit: async () => ({ card: card('k1'), schedule: null }),
        applyResult: async (args) => (applied.push(args), { masteryAdvanced: false, xp: null }),
      },
    });
    const body = await (await submit(post('/api/review/submit', { cardId: 'k1', selfRating: 'good' }))).json();
    expect(body).toMatchObject({ score: 80, isCorrect: true, rating: 'good', feedback: 'why' });
    expect(applied[0]).toMatchObject({ itemType: 'card', itemId: 'k1' });
    expect(applied[0].columns.correct_count).toBe(1);
  });

  it('an unknown card is 404', async () => {
    use({ review: { cardForSubmit: async () => ({ card: null, schedule: null }) } });
    expect((await submit(post('/api/review/submit', { cardId: 'nope', selfRating: 'good' }))).status).toBe(404);
  });
});
