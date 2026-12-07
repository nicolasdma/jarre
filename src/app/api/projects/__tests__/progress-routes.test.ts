/**
 * The progress routes of front D on a fake DataAccess (plan 6.1): projects,
 * project status, learn progress, exercises and engagement. Each test checks
 * what the route asks of the port and that its JSON keeps the contract of the
 * Supabase version.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DataError, type DataAccess } from '@/data';
import { fakeData, fakeProfile, FAKE_USER } from '@/data/testing/fake';
import type { ProjectWithProgress } from '@/data/ports/progress';

const session = vi.hoisted(() => ({ data: undefined as unknown }));

vi.mock('@/auth/session', () => ({
  getSession: async () => ({ user: FAKE_USER, forbidden: false, data: session.data, supabase: {} }),
}));

function use(data: DataAccess) {
  session.data = data;
}

function request(url: string, body?: unknown): Request {
  return new Request(`http://localhost${url}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
}

const params = <P,>(value: P) => ({ params: Promise.resolve(value) });

beforeEach(() => {
  session.data = fakeData();
});

const PROJECT: ProjectWithProgress = {
  project: {
    id: 'p-2',
    title: 'KV store',
    phase: '2',
    description: 'Build it',
    deliverables: ['repo'],
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    track: 'ai',
  },
  progress: { status: 'in_progress', started_at: '2026-12-01T00:00:00.000Z', completed_at: null },
  concepts: [{ id: 'replication', name: 'Replication' }],
};

describe('GET /api/projects', () => {
  it('answers every project with its status and concepts', async () => {
    use(fakeData({ progress: { projects: async () => [PROJECT, { ...PROJECT, project: { ...PROJECT.project, id: 'p-3' }, progress: null, concepts: [] }] } }));
    const { GET } = await import('../route');
    const response = await GET(request('/api/projects'));
    expect(await response.json()).toEqual({
      projects: [
        {
          id: 'p-2',
          title: 'KV store',
          phase: '2',
          description: 'Build it',
          deliverables: ['repo'],
          status: 'in_progress',
          startedAt: '2026-12-01T00:00:00.000Z',
          completedAt: null,
          concepts: [{ id: 'replication', name: 'Replication' }],
        },
        {
          id: 'p-3',
          title: 'KV store',
          phase: '2',
          description: 'Build it',
          deliverables: ['repo'],
          status: 'not_started',
          startedAt: null,
          completedAt: null,
          concepts: [],
        },
      ],
    });
  });

  it('is 500 when the read fails', async () => {
    use(fakeData({ progress: { projects: async () => { throw new Error('down'); } } }));
    const { GET } = await import('../route');
    expect((await GET(request('/api/projects'))).status).toBe(500);
  });
});

describe('POST /api/projects/[projectId]/update-status', () => {
  it('completing advances the concepts the rule allows (level 1 to 2)', async () => {
    const setProjectStatus = vi.fn(async () => ({ advanced: ['replication'] }));
    use(
      fakeData({
        progress: {
          projectLevels: async () => ({
            project: { id: 'p-2', title: 'KV store' },
            concepts: [
              { concept_id: 'replication', level: '1' as const },
              { concept_id: 'partitioning', level: '0' as const },
              { concept_id: 'consensus', level: '3' as const },
            ],
          }),
          setProjectStatus,
        },
      }),
    );
    const { POST } = await import('../[projectId]/update-status/route');
    const response = await POST(request('/api/projects/p-2/update-status', { status: 'completed' }), params({ projectId: 'p-2' }));
    expect(await response.json()).toEqual({ status: 'completed', advancedConcepts: ['replication'] });
    expect(setProjectStatus).toHaveBeenCalledWith({
      project_id: 'p-2',
      status: 'completed',
      advance: [{ concept_id: 'replication', from: '1', to: '2' }],
    });
  });

  it('starting advances nothing; a bad status is 400; no project is 404', async () => {
    const setProjectStatus = vi.fn(async () => ({ advanced: [] }));
    use(fakeData({ progress: { projectLevels: async () => ({ project: { id: 'p', title: 't' }, concepts: [{ concept_id: 'c', level: '1' as const }] }), setProjectStatus } }));
    const { POST } = await import('../[projectId]/update-status/route');
    await POST(request('/x', { status: 'in_progress' }), params({ projectId: 'p' }));
    expect(setProjectStatus).toHaveBeenCalledWith({ project_id: 'p', status: 'in_progress', advance: [] });
    expect((await POST(request('/x', { status: 'done' }), params({ projectId: 'p' }))).status).toBe(400);

    use(fakeData({ progress: { projectLevels: async () => null } }));
    expect((await POST(request('/x', { status: 'completed' }), params({ projectId: 'nope' }))).status).toBe(404);
  });
});

describe('/api/learn/progress', () => {
  const row = {
    id: 'lp-1',
    user_id: FAKE_USER.id,
    resource_id: 'ddia-ch1',
    current_step: 'learn',
    active_section: 2,
    completed_sections: [0, 1],
    section_state: { a: 1 },
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    review_state: null,
  };

  it('GET answers the saved place, null without one, and 400 without a resource', async () => {
    const learn = vi.fn(async () => row);
    use(fakeData({ progress: { learn } }));
    const { GET } = await import('../../learn/progress/route');
    expect(await (await GET(request('/api/learn/progress?resourceId=ddia-ch1'))).json()).toEqual({
      currentStep: 'learn',
      activeSection: 2,
      completedSections: [0, 1],
      sectionState: { a: 1 },
      reviewState: null,
    });
    expect(learn).toHaveBeenCalledWith('ddia-ch1');

    use(fakeData({ progress: { learn: async () => null } }));
    expect(await (await GET(request('/api/learn/progress?resourceId=x'))).json()).toBeNull();
    expect((await GET(request('/api/learn/progress'))).status).toBe(400);
  });

  it('POST saves with the defaults of always', async () => {
    const saveLearn = vi.fn(async () => undefined);
    use(fakeData({ progress: { saveLearn } }));
    const { POST } = await import('../../learn/progress/route');
    const response = await POST(request('/api/learn/progress', { resourceId: 'ddia-ch1', currentStep: 'learn' }));
    expect(await response.json()).toEqual({ ok: true });
    expect(saveLearn).toHaveBeenCalledWith({
      resource_id: 'ddia-ch1',
      current_step: 'learn',
      active_section: 0,
      completed_sections: [],
      section_state: {},
      review_state: null,
    });
    expect((await POST(request('/api/learn/progress', { resourceId: 'x' }))).status).toBe(400);

    use(fakeData({ progress: { saveLearn: async () => { throw new Error('down'); } } }));
    const failed = await POST(request('/api/learn/progress', { resourceId: 'x', currentStep: 'learn' }));
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: 'Failed to save progress' });
  });
});

describe('POST /api/exercises/submit', () => {
  it('records the answer and answers its attempt number', async () => {
    const submitExercise = vi.fn(async () => ({ attempt_number: 3 }));
    use(fakeData({ progress: { submitExercise } }));
    const { POST } = await import('../../exercises/submit/route');
    const response = await POST(
      request('/api/exercises/submit', { exerciseId: 'ex', exerciseType: 'sequence', score: 70, isCorrect: true }),
    );
    expect(await response.json()).toEqual({ ok: true, attemptNumber: 3 });
    expect(submitExercise).toHaveBeenCalledWith({
      exercise_id: 'ex',
      exercise_type: 'sequence',
      section_id: null,
      concept_id: null,
      score: 70,
      is_correct: true,
      details: {},
      time_spent_seconds: null,
    });
  });

  it('is 500 with ok: false when the save fails, and 400 without the required fields', async () => {
    use(fakeData({ progress: { submitExercise: async () => { throw new Error('nope'); } } }));
    const { POST } = await import('../../exercises/submit/route');
    const failed = await POST(request('/x', { exerciseId: 'ex', exerciseType: 't', score: 1, isCorrect: false }));
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ ok: false, error: 'nope' });
    expect((await POST(request('/x', { exerciseId: 'ex' }))).status).toBe(400);
  });
});

describe('GET /api/engagement/status', () => {
  it('answers XP, streak and the daily goal from the profile', async () => {
    const today = new Date().toISOString().slice(0, 10);
    use(
      fakeData(
        {},
        fakeProfile({
          total_xp: 340,
          xp_level: 2,
          daily_xp_earned: 60,
          daily_xp_date: today,
          daily_xp_target: 50,
          streak_days: 4,
          longest_streak: 9,
          last_active_at: new Date().toISOString(),
        }),
      ),
    );
    const { GET } = await import('../../engagement/status/route');
    expect(await (await GET(request('/api/engagement/status'))).json()).toEqual({
      totalXp: 340,
      xpLevel: 2,
      dailyXp: 60,
      dailyTarget: 50,
      dailyGoalComplete: true,
      streakDays: 4,
      longestStreak: 9,
      streakAlive: true,
    });
  });

  it('answers the defaults without a profile', async () => {
    use(fakeData({ account: { profile: async () => { throw new DataError('not_found', 'no profile'); } } }));
    const { GET } = await import('../../engagement/status/route');
    expect(await (await GET(request('/api/engagement/status'))).json()).toEqual({
      totalXp: 0,
      xpLevel: 1,
      dailyXp: 0,
      dailyTarget: 50,
      dailyGoalComplete: false,
      streakDays: 0,
      longestStreak: 0,
      streakAlive: false,
    });
  });
});
