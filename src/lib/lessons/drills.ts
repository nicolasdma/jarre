/**
 * Lesson drills as the practice views take them. The rows come with the
 * lesson (`data.content.lesson`, `data.content.feed`), each with the URL of
 * its audio already resolved: Convex file URLs do not expire (plan 3.5), so
 * there is nothing to sign or to cache here any more.
 */

import type { PracticeDrill } from '@/components/practice/types';
import type { LessonDrill } from '@/data/ports/content';
import { segmentsFit, type PhraseSegment } from '@/lib/practice/phrase-segments';
import { dataFrom, type DataSource } from './data-source';

/** Phrase timings as stored: kept only when they are a well-formed list for this text. */
function storedSegments(text: string, value: unknown): PhraseSegment[] | null {
  if (!Array.isArray(value)) return null;
  const segments = value.map((s) => ({ start: Number((s as PhraseSegment)?.start), end: Number((s as PhraseSegment)?.end) }));
  return segmentsFit(text, segments) ? segments : null;
}

/** One drill row as the practice views take it. */
export function toPracticeDrill(row: LessonDrill): PracticeDrill {
  return {
    slug: row.slug,
    title: row.title,
    priority: row.priority,
    textEn: row.text_en,
    textEs: row.text_es,
    audioUrl: row.audio_url,
    conceptId: row.concept_id,
    segments: storedSegments(row.text_en, row.segments),
  };
}

/**
 * Drill rows as the practice views take them.
 *
 * `source` is only checked: src/app/learn/[resourceId]/page.tsx (front D)
 * still calls this with its client first. Both go at integration with the
 * bridge of ./data-source.ts; then `rows.map(toPracticeDrill)` is the call.
 */
export async function toPracticeDrills(source: DataSource, rows: LessonDrill[]): Promise<PracticeDrill[]> {
  dataFrom(source);
  return rows.map(toPracticeDrill);
}

/** Which of these resources have practice drills. */
export async function resourcesWithDrills(source: DataSource, resourceIds: string[]): Promise<Set<string>> {
  return new Set(await dataFrom(source).content.resourcesWithDrills(resourceIds));
}

/**
 * @deprecated Compile bridge, deleted at integration. Audio URLs come with the
 * drills (`LessonDrill.audio_url`) and, for a refresh, from front B's
 * `data.files.audioUrls`. Kept only so src/app/api/feed/sign-audio (front B)
 * compiles until its conversion lands.
 */
export async function signLessonAudio(source: DataSource, paths: string[]): Promise<Map<string, string>> {
  dataFrom(source);
  void paths;
  throw new Error('signLessonAudio is gone: audio URLs come from data.files.audioUrls (front B)');
}
