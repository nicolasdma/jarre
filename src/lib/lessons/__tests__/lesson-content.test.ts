import { beforeEach, describe, expect, it } from 'vitest';
import { forgetLessons, loadLessonContent } from '../lesson-content';

/** A stand-in database: one lesson whose title and fingerprint the test changes. */
function fakeDb() {
  const state = { title: 'v1', version: 'a', reads: 0, versionReads: 0, onContentRead: () => {} };
  const query = (table: string) => {
    const result = () => {
      if (table === 'resources') {
        state.reads++;
        state.onContentRead();
        return { data: { title: state.title, type: 'lesson', url: null, interview: null }, error: null };
      }
      return { data: [], error: null };
    };
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order']) q[m] = () => q;
    q.maybeSingle = async () => result();
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve);
    return q;
  };
  const supabase = {
    from: query,
    rpc: async () => {
      state.versionReads++;
      return { data: state.version, error: null };
    },
  };
  return { state, supabase: supabase as never };
}

function deferred() {
  const tasks: (() => Promise<void>)[] = [];
  return { defer: (task: () => Promise<void>) => void tasks.push(task), run: async () => { for (const t of tasks.splice(0)) await t(); } };
}

describe('loadLessonContent', () => {
  beforeEach(() => forgetLessons());

  it('reads the content once, then only the fingerprint', async () => {
    const { state, supabase } = fakeDb();
    const { defer, run } = deferred();
    expect((await loadLessonContent(supabase, 'l1', defer)).resource?.title).toBe('v1');
    await run();
    const readsAfterFill = state.reads;

    expect((await loadLessonContent(supabase, 'l1', defer)).resource?.title).toBe('v1');
    expect(state.reads).toBe(readsAfterFill);
  });

  it('shows a changed lesson at the next load', async () => {
    const { state, supabase } = fakeDb();
    const { defer, run } = deferred();
    await loadLessonContent(supabase, 'l1', defer);
    await run();

    state.title = 'v2';
    state.version = 'b';
    expect((await loadLessonContent(supabase, 'l1', defer)).resource?.title).toBe('v2');
  });

  it('does not keep content read while the lesson was being written', async () => {
    const { state, supabase } = fakeDb();
    const { defer, run } = deferred();
    await loadLessonContent(supabase, 'l1', defer);
    // The fill reads a half-written lesson: the fingerprint moves under it.
    state.onContentRead = () => { state.version = 'mid-write'; };
    await run();
    state.onContentRead = () => {};

    const before = state.reads;
    await loadLessonContent(supabase, 'l1', defer);
    expect(state.reads).toBe(before + 1);
  });

  it('keeps nothing without a fingerprint', async () => {
    const { state, supabase } = fakeDb();
    (supabase as unknown as { rpc: unknown }).rpc = async () => ({ data: null, error: { message: 'function not found' } });
    const { defer, run } = deferred();
    await loadLessonContent(supabase, 'l1', defer);
    await run();
    const before = state.reads;
    await loadLessonContent(supabase, 'l1', defer);
    expect(state.reads).toBe(before + 1);
  });
});
