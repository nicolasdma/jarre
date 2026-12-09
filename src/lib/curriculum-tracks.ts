/**
 * The curricula (tracks) Jarre has: the one list every reader uses (the
 * library tabs, the lesson format, the URL parser), and the order the library
 * shows them in.
 *
 * The library lists the most recently used curriculum first. "Used" is the
 * learner choosing it in the library; the browser keeps that history in a
 * cookie, so the server renders the tabs already in order (no reorder after
 * hydration). Tracks never used keep their catalog order after the used ones.
 */

export const CURRICULUM_TRACKS = ['ai', 'travel', 'aventura', 'entrevistas', 'ana'] as const;

export type CurriculumTrack = (typeof CURRICULUM_TRACKS)[number];

/** The track a missing or unknown `?track=` means. */
export const DEFAULT_TRACK: CurriculumTrack = 'ai';

export function isCurriculumTrack(value: unknown): value is CurriculumTrack {
  return typeof value === 'string' && (CURRICULUM_TRACKS as readonly string[]).includes(value);
}

export function parseTrack(value: unknown): CurriculumTrack {
  return isCurriculumTrack(value) ? value : DEFAULT_TRACK;
}

/** Cookie with the recently used tracks, most recent first, comma separated. */
export const RECENT_TRACKS_COOKIE = 'jarre-recent-tracks';

/** One year: the order is a preference, not a session. */
export const RECENT_TRACKS_MAX_AGE_S = 60 * 60 * 24 * 365;

/** Reads the cookie value: known tracks only, no repeats, most recent first. */
export function parseRecentTracks(raw: string | null | undefined): CurriculumTrack[] {
  if (!raw) return [];
  const seen = new Set<CurriculumTrack>();
  for (const part of raw.split(',')) {
    const name = part.trim();
    if (isCurriculumTrack(name)) seen.add(name);
  }
  return [...seen];
}

/** The history after using `track`: it moves to the front. */
export function noteTrackUsed(recent: readonly CurriculumTrack[], track: CurriculumTrack): CurriculumTrack[] {
  return [track, ...recent.filter((t) => t !== track)];
}

export function serializeRecentTracks(recent: readonly CurriculumTrack[]): string {
  return recent.join(',');
}

/** Every track exactly once: the used ones by recency, then the rest in catalog order. */
export function orderTracks(recent: readonly CurriculumTrack[]): CurriculumTrack[] {
  const used = parseRecentTracks(serializeRecentTracks(recent));
  return [...used, ...CURRICULUM_TRACKS.filter((t) => !used.includes(t))];
}
