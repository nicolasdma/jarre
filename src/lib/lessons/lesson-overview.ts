/**
 * What a lesson says about itself before the first section: its summary and a
 * line per section. It comes from the lesson's `activate` block (a lesson JSON
 * or the pipeline write it to `resource_bodies.activate_data`), which is stored
 * as free JSON, so it is read defensively: anything that is not a non-empty
 * string is dropped.
 */
export interface LessonOverview {
  summary: string | null;
  /** By section number (1-based), the one-line description of that section. */
  sectionBlurbs: Record<number, string>;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function parseLessonOverview(activate: unknown): LessonOverview {
  const overview: LessonOverview = { summary: null, sectionBlurbs: {} };
  if (!activate || typeof activate !== 'object') return overview;
  const block = activate as { summary?: unknown; sections?: unknown };
  overview.summary = text(block.summary);
  if (Array.isArray(block.sections)) {
    for (const entry of block.sections) {
      if (!entry || typeof entry !== 'object') continue;
      const { number, description } = entry as { number?: unknown; description?: unknown };
      const blurb = text(description);
      if (typeof number === 'number' && Number.isInteger(number) && number > 0 && blurb) {
        overview.sectionBlurbs[number] = blurb;
      }
    }
  }
  return overview;
}

/**
 * The blurb to show under a section title: the description without the title
 * it often repeats as a prefix ("La ronda: qué es…" under "La ronda"), and
 * nothing when it only repeats the title.
 */
export function sectionBlurb(title: string, blurb: string | undefined): string | null {
  if (!blurb) return null;
  const clean = blurb.trim();
  const head = title.trim().toLowerCase();
  if (clean.toLowerCase() === head) return null;
  if (clean.toLowerCase().startsWith(`${head}:`)) {
    const rest = clean.slice(head.length + 1).trim();
    return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : null;
  }
  return clean;
}
