import { beforeEach, describe, expect, it } from 'vitest';
import type { Lesson } from '@/data/ports/content';
import { fakeData } from '@/data/testing/fake';
import { unmigratedSupabase } from '@/auth/unmigrated';
import { forgetLessons, loadLessonContent } from '../lesson-content';

function lessonAt(version: number, title: string): Lesson {
  return {
    version,
    resource: { title, type: 'lecture', url: null, interview: null },
    sections: [],
    concepts: [],
    quizzes: [],
    videoSegments: [],
    drillRows: [],
  };
}

/** A stand-in content port: one lesson whose title and version the test changes. */
function fakeContent() {
  const state = { lesson: lessonAt(1, 'v1') as Lesson | null, reads: 0, versionReads: 0 };
  const data = fakeData({
    content: {
      lesson: async () => {
        state.reads++;
        return state.lesson;
      },
      lessonVersion: async () => {
        state.versionReads++;
        return state.lesson?.version ?? null;
      },
    },
  });
  return { state, data };
}

describe('loadLessonContent', () => {
  beforeEach(() => forgetLessons());

  it('reads the content once, then only the version', async () => {
    const { state, data } = fakeContent();
    expect((await loadLessonContent(data, 'l1')).resource?.title).toBe('v1');
    expect(state.reads).toBe(1);

    expect((await loadLessonContent(data, 'l1')).resource?.title).toBe('v1');
    expect(state.reads).toBe(1);
    expect(state.versionReads).toBe(1);
  });

  it('shows a changed lesson at the next load', async () => {
    const { state, data } = fakeContent();
    await loadLessonContent(data, 'l1');
    state.lesson = lessonAt(2, 'v2');
    expect((await loadLessonContent(data, 'l1')).resource?.title).toBe('v2');
    expect(state.reads).toBe(2);
  });

  it('never hands the remembered lesson to a caller who may not read it', async () => {
    const { state, data } = fakeContent();
    await loadLessonContent(data, 'l1');
    state.lesson = null; // this caller gets no version and no lesson
    const content = await loadLessonContent(data, 'l1');
    expect(content.resource).toBeNull();
    expect(content.sections).toEqual([]);
  });

  it('keeps nothing for a lesson that does not exist', async () => {
    const { state, data } = fakeContent();
    state.lesson = null;
    await loadLessonContent(data, 'missing');
    await loadLessonContent(data, 'missing');
    expect(state.reads).toBe(2);
    expect(state.versionReads).toBe(0);
  });

  it('refuses an unconverted caller that still passes its Supabase client', async () => {
    await expect(loadLessonContent(unmigratedSupabase(), 'l1')).rejects.toThrow(/Ruta sin migrar/);
  });
});
