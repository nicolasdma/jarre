/**
 * Lesson drills as the practice views take them. The rows come with the
 * lesson (`data.content.lesson`, `data.content.feed`), each with the URL of
 * its audio already resolved: Convex file URLs do not expire (plan 3.5), so
 * there is nothing to sign or to cache here any more.
 */

import type { PracticeDrill } from '@/components/practice/types';
import type { LessonDrill } from '@/data/ports/content';
import { segmentsFit, type PhraseSegment } from '@/lib/practice/phrase-segments';
import type { DataAccess } from '@/data';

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

/** Drill rows as the practice views take them. */
export function toPracticeDrills(rows: LessonDrill[]): PracticeDrill[] {
  return rows.map(toPracticeDrill);
}

/** Which of these resources have practice drills. */
export async function resourcesWithDrills(data: DataAccess, resourceIds: string[]): Promise<Set<string>> {
  return new Set(await data.content.resourcesWithDrills(resourceIds));
}
