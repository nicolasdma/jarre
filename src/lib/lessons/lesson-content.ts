/**
 * What a lesson page shows that is the same for every learner: the resource,
 * its sections, concepts, quizzes, video segments and drills. One owner for
 * that read, kept in memory per server instance.
 *
 * Why keep it: a lesson is several hundred kB, read on every open. A visit to
 * a lesson already in memory asks the database only for its version (one
 * document, `data.content.lessonVersion`) and reuses the content when it
 * matches. Every content write of a lesson bumps the version (plan 3.6.5), so
 * a re-seeded lesson shows at the next load, never a stale one.
 *
 * The content is kept from the request's own read: `data.content.lesson` is
 * one query, one consistent snapshot, and carries the version it was read at.
 *
 * Reads go through the caller's data, so the access rule decides what a
 * caller sees: one who may not read a lesson gets no version (null), never
 * the one in memory, and then reads (nothing) for themselves.
 */

import type { Lesson, LessonQuiz } from '@/data/ports/content';
import type { InlineQuiz } from '@/types';
import { dataFrom, type DataSource } from './data-source';

/** A quiz as the lesson views take it: its format and options as the app types them. */
export type LessonContentQuiz = Omit<LessonQuiz, 'format' | 'options'> & {
  format: InlineQuiz['format'];
  options: InlineQuiz['options'];
};

export interface LessonContent {
  resource: Lesson['resource'] | null;
  sections: Lesson['sections'];
  /** resource_concepts rows with their concept embedded. */
  concepts: Lesson['concepts'];
  /** Active inline quizzes, by sort_order. */
  quizzes: LessonContentQuiz[];
  /** video_segments rows, by sort_order. */
  videoSegments: Lesson['videoSegments'];
  /** lesson_drills rows with their audio URL, by priority then slug. */
  drillRows: Lesson['drillRows'];
}

const MAX_LESSONS = 40;
const remembered = new Map<string, { version: number; content: LessonContent }>();

const NO_LESSON: LessonContent = {
  resource: null,
  sections: [],
  concepts: [],
  quizzes: [],
  videoSegments: [],
  drillRows: [],
};

function toContent(lesson: Lesson): LessonContent {
  const { version, ...content } = lesson;
  void version;
  // The stored format and options are the ones the lesson format writes (InlineQuiz).
  return { ...content, quizzes: lesson.quizzes as LessonContentQuiz[] };
}

function remember(resourceId: string, version: number, content: LessonContent): void {
  remembered.delete(resourceId);
  remembered.set(resourceId, { version, content });
  while (remembered.size > MAX_LESSONS) {
    const oldest = remembered.keys().next().value;
    if (oldest === undefined) break;
    remembered.delete(oldest);
  }
}

/**
 * The lesson's shared content: from memory when its version has not moved,
 * otherwise read and kept. A resource the caller may not read is no lesson.
 *
 * `_defer` is still accepted because src/app/learn/[resourceId]/page.tsx
 * (front D) passes next's `after`; nothing is deferred any more. It goes with
 * the bridge of ./data-source.ts at integration.
 */
export async function loadLessonContent(
  source: DataSource,
  resourceId: string,
  _defer?: unknown,
): Promise<LessonContent> {
  void _defer;
  const data = dataFrom(source);
  const hit = remembered.get(resourceId);
  if (hit) {
    if ((await data.content.lessonVersion(resourceId)) === hit.version) {
      // Most recently used last.
      remember(resourceId, hit.version, hit.content);
      return hit.content;
    }
    remembered.delete(resourceId);
  }
  const lesson = await data.content.lesson(resourceId);
  if (!lesson) return NO_LESSON;
  const content = toContent(lesson);
  remember(resourceId, lesson.version, content);
  return content;
}

/** Test hook. */
export function forgetLessons(): void {
  remembered.clear();
}
