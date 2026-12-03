/**
 * What a lesson page shows that is the same for every learner: the resource,
 * its sections, concepts, quizzes, video segments and drill rows. One owner
 * for those reads, kept in memory per server instance.
 *
 * Why keep it: a lesson is several hundred kB and the database answers from
 * far away, so reading it took 0.5 to 0.7 s on every open. A visit to a lesson
 * already in memory asks the database only for its fingerprint
 * (`lesson_content_version`, migration 20261203040000: a hash of every row
 * involved) and reuses the content when it matches, so a re-seeded lesson
 * shows at the next load, never a stale one.
 *
 * How it is filled: never from the request's own reads (a write could land
 * between them). After the response, `remember` reads fingerprint, content,
 * fingerprint, and keeps the content only if both fingerprints agree.
 *
 * Reads go through the caller's client, so row level security decides what a
 * caller sees: one who cannot read a lesson gets another fingerprint than the
 * one in memory, and then reads (nothing) for themselves.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { InlineQuiz } from '@/types';
import { fetchDrillRows, type DrillRow } from './drills';

interface ConceptRow {
  id: string;
  name: string;
  canonical_definition: string;
}

interface QuizRow {
  id: string;
  section_id: string;
  position_after_heading: string;
  sort_order: number;
  format: InlineQuiz['format'];
  question_text: string;
  options: InlineQuiz['options'];
  correct_answer: string;
  explanation: string;
  justification_hint: string | null;
}

interface VideoSegmentRow {
  id: string;
  section_id: string;
  position_after_heading: string;
  sort_order: number;
  youtube_video_id: string;
  start_seconds: number;
  end_seconds: number;
  label: string | null;
}

export interface LessonContent {
  resource: { title: string; type: string; url: string | null; interview: unknown } | null;
  sections: {
    id: string;
    resource_id: string;
    concept_id: string;
    section_title: string;
    content_markdown: string;
    sort_order: number;
  }[];
  /** resource_concepts rows with their concept embedded. */
  concepts: { concept_id: string; is_prerequisite: boolean; concepts: ConceptRow | ConceptRow[] | null }[];
  /** inline_quizzes rows (active only), by sort_order. */
  quizzes: QuizRow[];
  /** video_segments rows, by sort_order. */
  videoSegments: VideoSegmentRow[];
  /** lesson_drills rows; empty when the read fails (a lesson without practice). */
  drillRows: DrillRow[];
}

const MAX_LESSONS = 40;
const remembered = new Map<string, { version: string; content: LessonContent }>();

/** Runs a task once the response is out (`after` from next/server in the app). */
type Defer = (task: () => Promise<void>) => void;

async function readVersion(supabase: SupabaseClient, resourceId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('lesson_content_version', { p_resource_id: resourceId });
  // No fingerprint (the migration is not applied here, or the read failed): nothing is kept.
  return error || typeof data !== 'string' ? null : data;
}

/** The lesson's shared content, straight from the database, in one round of parallel queries. */
export async function fetchLessonContent(supabase: SupabaseClient, resourceId: string): Promise<LessonContent> {
  const [resource, sections, concepts, quizzes, videoSegments, drillRows] = await Promise.all([
    supabase.from('resources').select('title, type, url, interview').eq('id', resourceId).maybeSingle(),
    supabase
      .from('resource_sections')
      .select('id, resource_id, concept_id, section_title, content_markdown, sort_order')
      .eq('resource_id', resourceId)
      .order('sort_order', { ascending: true }),
    supabase
      .from('resource_concepts')
      .select('concept_id, is_prerequisite, concepts (id, name, canonical_definition)')
      .eq('resource_id', resourceId),
    // Quizzes and video segments find their sections by the resource, not by
    // a list of section ids read first.
    supabase
      .from('inline_quizzes')
      .select('*, resource_sections!inner (resource_id)')
      .eq('resource_sections.resource_id', resourceId)
      .eq('is_active', true)
      .order('sort_order'),
    supabase
      .from('video_segments')
      .select('*, resource_sections!inner (resource_id)')
      .eq('resource_sections.resource_id', resourceId)
      .order('sort_order'),
    fetchDrillRows(supabase, resourceId).catch(() => [] as DrillRow[]),
  ]);
  return {
    resource: resource.data,
    sections: sections.data ?? [],
    concepts: concepts.data ?? [],
    quizzes: quizzes.data ?? [],
    videoSegments: videoSegments.data ?? [],
    drillRows,
  };
}

/** Reads the lesson between two fingerprints and keeps it if nothing changed meanwhile. */
async function remember(supabase: SupabaseClient, resourceId: string): Promise<void> {
  const before = await readVersion(supabase, resourceId);
  if (!before) return;
  const content = await fetchLessonContent(supabase, resourceId);
  if (!content.resource) return;
  if ((await readVersion(supabase, resourceId)) !== before) return;
  remembered.delete(resourceId);
  remembered.set(resourceId, { version: before, content });
  while (remembered.size > MAX_LESSONS) {
    const oldest = remembered.keys().next().value;
    if (oldest === undefined) break;
    remembered.delete(oldest);
  }
}

export async function loadLessonContent(
  supabase: SupabaseClient,
  resourceId: string,
  defer: Defer,
): Promise<LessonContent> {
  const hit = remembered.get(resourceId);
  if (hit) {
    if ((await readVersion(supabase, resourceId)) === hit.version) {
      // Most recently used last.
      remembered.delete(resourceId);
      remembered.set(resourceId, hit);
      return hit.content;
    }
    remembered.delete(resourceId);
  }
  const content = await fetchLessonContent(supabase, resourceId);
  if (content.resource) defer(() => remember(supabase, resourceId).catch(() => {}));
  return content;
}

/** Test hook. */
export function forgetLessons(): void {
  remembered.clear();
}
