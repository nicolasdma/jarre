#!/usr/bin/env tsx
/**
 * Load a lesson JSON into the content tables, idempotently.
 *
 *   npx tsx scripts/seed-lesson.ts <lesson.json> [--user <uuid>] [--tts] [--dry-run] [--enroll | --no-enroll]
 *
 * Library tab and folder: the lesson's `track` and `phase` (docs/lesson-format.md).
 *   track "entrevistas": phase "1" real interviews, "2" your projects, "3" calls
 *     and sales, "4" videos and presentations, "5" fictional jobs, "6" technical
 *     topics. Every interview lesson goes here.
 *   track "ana": phase "1" data integrity (ALCOA+), for Ana's practice.
 *   track "ai" / "travel" / "aventura": the curricula of those tabs.
 * A new lesson goes first in its phase; a re-seeded one keeps its place.
 *
 * Writes (through `dataForService()`, src/data: the Convex deployment of
 * NEXT_PUBLIC_CONVEX_URL with JARRE_SERVICE_KEY, from `.env` and `.env.local`):
 * concepts, resources (and their body), resource_concepts, resource_sections,
 * inline_quizzes, question_bank, concept_cards, lesson_drills, drill audio in
 * the lesson audio storage; for the owner, unless enrollment is off:
 * concept_progress at level 1 and the cards enrolled in review_schedule (same
 * rows as /api/review/enroll).
 *
 * Enrollment: the lesson's `enroll_cards` (default true), overridden by
 * --enroll / --no-enroll. A content pack sets it false. Even when on, a card
 * whose content (front and back) the owner already has enrolled, from any
 * lesson, is not enrolled again (`selectCardsToEnroll`): re-namespaced copies
 * of a lesson used to land in the deck twice.
 *
 * Re-running updates in place: every row has a stable id derived from the
 * lesson, so review progress survives. Rows the lesson no longer has are
 * deactivated (quizzes, questions, cards) or deleted (drills, sections).
 *
 * Drill audio: the drill's `audio` path, else `<lesson dir>/audios/<drill id>.m4a`,
 * else (only with --tts) Gemini TTS saved to that same path. A file whose
 * bytes are already stored is not sent again. Phrase timings for Frase por
 * frase: the drill's `segments`, else the `<audio name>.segments.json` next
 * to the audio (scripts/align-drill-segments.ts) when it was made from this
 * text and this file. Format: docs/lesson-format.md.
 */

import { config as loadEnv } from 'dotenv';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataForService, type DataAccess } from '../src/data';
import type { LessonWrite } from '../src/data/ports/contentWrite';
import {
  LessonSchema,
  cardContentKey,
  drillAudioPath,
  drillSegments,
  lessonSortOrder,
  mapCard,
  mapQuiz,
  normalizeSectionMarkdown,
  resolveQuizHeading,
  sectionHeadings,
  segmentsSidecarPath,
  selectCardsToEnroll,
  stableUuid,
  type DrillSegmentsFile,
  type Lesson,
} from '../src/lib/lessons/lesson-format';
import { synthesizeDrillSpeech } from '../src/lib/llm/gemini-tts';
import { verifyCodingConfig } from '../src/lib/coding/verify';
import { runInThread } from './lib/coding-runner';

/** The name the output gives the lesson audio storage (it was the Supabase bucket's). */
const AUDIO_STORE = 'lesson-audio';
const AUDIO_CONTENT_TYPE = 'audio/mp4';
const TTS_PACE_MS = 20_000;

export interface SeedArgs {
  file: string;
  userId?: string;
  tts: boolean;
  dryRun: boolean;
  /** --enroll / --no-enroll; undefined → the lesson's `enroll_cards` (default true). */
  enroll?: boolean;
}

export function parseArgs(argv: string[]): SeedArgs {
  const args: SeedArgs = { file: '', tts: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--user') args.userId = argv[++i];
    else if (a === '--tts') args.tts = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--enroll') args.enroll = true;
    else if (a === '--no-enroll') args.enroll = false;
    else if (!a.startsWith('--')) args.file = a;
    else throw new Error(`Unknown flag ${a}`);
  }
  if (!args.file) {
    throw new Error([
      'Usage: npx tsx scripts/seed-lesson.ts <lesson.json> [--user <uuid>] [--tts] [--dry-run] [--enroll | --no-enroll]',
      'The tab comes from the lesson\'s "track" and "phase": interviews go to "entrevistas"',
      '(phase 1 real interviews, 2 projects, 3 calls and sales, 4 videos, 5 fictional jobs, 6 technical topics),',
      'Ana\'s lessons to "ana" (phase 1).',
    ].join('\n'));
  }
  return args;
}

function expandHome(p: string): string {
  return p.startsWith('~/') ? join(process.env.HOME ?? '', p.slice(2)) : p;
}

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

function localAudioFor(lessonDir: string, drill: Lesson['drills'][number]): string | null {
  const candidates = [drill.audio ? resolve(lessonDir, expandHome(drill.audio)) : null, join(lessonDir, 'audios', `${drill.id}.m4a`)];
  return candidates.find((p): p is string => Boolean(p && existsSync(p))) ?? null;
}

/** The text as spoken: a pause mark (" / ") becomes a comma, or nothing after punctuation. */
function speakable(text: string): string {
  return text.replace(/([.,:;!?])?\s+\/(?=\s|$)/g, (_, p: string | undefined) => (p ?? ',')).replace(/\s+/g, ' ').trim();
}

/** Phrase timings for a drill (see drillSegments): its own, else the sidecar next to its audio. */
function segmentsFor(drill: Lesson['drills'][number], local: string | null): { segments: { start: number; end: number }[] | null; why: string | null } {
  const sidecarPath = local ? segmentsSidecarPath(local) : null;
  const sidecar = sidecarPath && existsSync(sidecarPath) ? (JSON.parse(readFileSync(sidecarPath, 'utf8')) as DrillSegmentsFile) : null;
  const sha1 = local ? createHash('sha1').update(readFileSync(local)).digest('hex') : null;
  return drillSegments(drill, sidecar, sha1);
}

async function generateAudio(text: string, out: string): Promise<void> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY is not set');
  const { pcm, sampleRate } = await synthesizeDrillSpeech(text, apiKey);
  mkdirSync(dirname(out), { recursive: true });
  const raw = `${out}.pcm`;
  writeFileSync(raw, pcm);
  try {
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 's16le', '-ar', String(sampleRate), '-ac', '1', '-i', raw, '-c:a', 'aac', '-b:a', '96k', out]);
  } finally {
    rmSync(raw, { force: true });
  }
}

// ---------------------------------------------------------------------------
// Owner
// ---------------------------------------------------------------------------

async function pickOwner(data: DataAccess, explicit?: string): Promise<{ id: string; label: string }> {
  if (explicit) return { id: explicit, label: 'from --user' };
  const list = await data.contentWrite.ownerCandidates(5);
  if (list.length === 0) throw new Error('No user_profiles rows: pass --user <uuid>');
  const top = list[0];
  console.log(`  user_profiles: ${list.length >= 5 ? '5+' : list.length} candidates; most recently active first:`);
  for (const r of list) console.log(`    ${r.id}  ${r.display_name ?? '(no name)'}  last_active=${r.last_active_at ?? '-'}  evals=${r.total_evaluations}`);
  return { id: top.id, label: `${top.display_name ?? '(no name)'}, most recently active` };
}

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------

/**
 * Seed one lesson. `data` is asked for only after a dry run would have
 * stopped, so `--dry-run` needs no backend.
 */
export async function seedLesson(args: SeedArgs, getData: () => DataAccess = dataForService): Promise<void> {
  const file = resolve(expandHome(args.file));
  const lessonDir = dirname(file);
  const lesson = LessonSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  const resourceId = lesson.id;

  const enrollCards = args.enroll ?? lesson.enroll_cards ?? true;
  console.log(`Lesson ${resourceId}: ${lesson.concepts.length} concepts, ${lesson.drills.length} drills, phase ${lesson.phase}, track ${lesson.track}, review enrollment ${enrollCards ? 'on' : 'off'}`);

  // Validate every section/quiz placement before touching the backend.
  const sections = lesson.concepts.map((c, i) => {
    const markdown = normalizeSectionMarkdown(c.section.markdown);
    const headings = sectionHeadings(markdown);
    return {
      concept: c,
      id: stableUuid(`${resourceId}/section/${c.id}`),
      sortOrder: i + 1,
      markdown,
      quizHeadings: c.quizzes.map((q) => resolveQuizHeading(q, headings)),
    };
  });

  // Coding round: every reference solution passes its tests and every starter fails one, or nothing is written.
  if (lesson.interview?.coding) {
    const coding = lesson.interview.coding;
    const drillIds = new Set(lesson.drills.map((d) => d.id));
    const conceptIds = new Set(lesson.concepts.map((c) => c.id));
    const badRefs = [
      ...coding.phases.filter((p) => p.drill && !drillIds.has(p.drill)).map((p) => `phase ${p.id}: unknown drill ${p.drill}`),
      ...coding.stuck_drills.filter((d) => !drillIds.has(d)).map((d) => `stuck_drills: unknown drill ${d}`),
      ...coding.problems.filter((p) => p.concept && !conceptIds.has(p.concept)).map((p) => `problem ${p.id}: unknown concept ${p.concept}`),
    ];
    if (badRefs.length) throw new Error(`Coding round: ${badRefs.join('; ')}`);
    const { ok, reports } = await verifyCodingConfig(coding, (req) => runInThread(req));
    for (const r of reports) {
      console.log(`  coding ${r.id}: solution ${r.solution.passed}/${r.solution.total}${r.problems.length ? ` · ${r.problems.join('; ')}` : ''}`);
    }
    if (!ok) throw new Error('Coding round failed verification (see above); nothing written.');
  }

  // Audio plan.
  const audio = lesson.drills.map((d) => ({ drill: d, local: localAudioFor(lessonDir, d) }));
  const missing = audio.filter((a) => !a.local);
  console.log(`  audio: ${audio.length - missing.length}/${audio.length} drills have a local file`);
  if (missing.length > 0 && args.tts) {
    console.log(`  generating ${missing.length} with Gemini TTS (${TTS_PACE_MS / 1000}s between calls)…`);
    for (const [i, a] of missing.entries()) {
      if (args.dryRun) break;
      const out = join(lessonDir, 'audios', `${a.drill.id}.m4a`);
      await generateAudio(speakable(a.drill.text_en), out);
      a.local = out;
      console.log(`    ${a.drill.id} → ${out}`);
      if (i < missing.length - 1) await new Promise((r) => setTimeout(r, TTS_PACE_MS));
    }
  } else if (missing.length > 0) {
    console.log(`  without audio (pass --tts to generate): ${missing.map((a) => a.drill.id).join(', ')}`);
  }

  // Phrase timings (after --tts, so a fresh recording is never paired with old timings).
  const timings = audio.map((a) => ({ drill: a.drill, local: a.local, ...segmentsFor(a.drill, a.local) }));
  const timed = timings.filter((t) => t.segments).length;
  const withAudio = timings.filter((t) => t.local);
  console.log(`  phrase timings: ${timed}/${withAudio.length} drills with audio`);
  for (const t of withAudio.filter((x) => !x.segments)) console.log(`    ${t.drill.id}: ${t.why} (run scripts/align-drill-segments.ts)`);

  if (args.dryRun) {
    console.log('Dry run: lesson is valid, nothing written.');
    return;
  }

  const data = getData();

  // Its place in the phase: kept when re-seeding, first in the phase when new.
  const placement = await data.contentWrite.placement(resourceId, lesson.track, lesson.phase);
  const sortOrder = lessonSortOrder(placement.sort_order, placement.phase_first === null ? [] : [placement.phase_first]);

  // Inline quizzes, open questions, cards: stable ids, stale ones deactivated below.
  const quizRows = sections.flatMap((s) => s.concept.quizzes.map((q, i) => ({
    id: stableUuid(`${resourceId}/quiz/${s.concept.id}/${i}`),
    section_id: s.id,
    position_after_heading: s.quizHeadings[i],
    sort_order: i,
    format: q.format,
    question_text: q.question,
    ...mapQuiz(q),
    explanation: q.explanation,
    justification_hint: q.justification_hint ?? null,
  })));
  const questionRows = sections.flatMap((s) => s.concept.open.map((q, i) => ({
    id: stableUuid(`${resourceId}/open/${s.concept.id}/${i}`),
    concept_id: s.concept.id,
    type: q.type,
    format: 'open',
    question_text: q.question,
    expected_answer: q.expected_answer,
    difficulty: q.difficulty,
    resource_section_id: s.id,
  })));
  const cardRows = lesson.concepts.flatMap((c) => c.cards.map((card, i) => ({
    id: stableUuid(`${resourceId}/card/${c.id}/${i}`),
    concept_id: c.id,
    card_type: card.type,
    ...mapCard(card),
    difficulty: card.difficulty,
  })));

  // Drill audio → storage first, so a drill row never names audio that is not there.
  let uploaded = 0;
  for (const a of audio) {
    if (!a.local) continue;
    await data.files.uploadAudio({
      path: drillAudioPath(resourceId, a.drill.id),
      bytes: readFileSync(a.local),
      content_type: AUDIO_CONTENT_TYPE,
    });
    uploaded++;
  }
  const drillRows = timings.map((a) => ({
    slug: a.drill.id,
    priority: a.drill.priority,
    title: a.drill.title,
    text_en: a.drill.text_en,
    text_es: a.drill.text_es ?? null,
    audio_path: a.local ? drillAudioPath(resourceId, a.drill.id) : null,
    concept_id: a.drill.concept ?? null,
    segments: a.segments,
  }));

  // Concepts: slugs equal ids. Lesson ids are namespaced (e.g. interview-*) so
  // they never collide with another track's concept (BACKLOG item 5).
  const write: LessonWrite = {
    resource: {
      id: resourceId,
      title: lesson.title,
      type: 'article',
      phase: lesson.phase,
      track: lesson.track,
      description: lesson.description,
      language: lesson.language,
      estimated_hours: Math.max(0.5, Math.round(lesson.concepts.length * 0.25 * 2) / 2),
      sort_order: sortOrder,
    },
    activate_data: lesson.activate ?? null,
    // A lesson without the key leaves the stored interview as it is.
    ...(lesson.interview !== undefined ? { interview: lesson.interview } : {}),
    concepts: lesson.concepts.map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.id,
      canonical_definition: c.definition,
      phase: lesson.phase,
      track: lesson.track,
    })),
    sections: sections.map((s) => ({
      id: s.id,
      concept_id: s.concept.id,
      section_title: s.concept.section.title,
      sort_order: s.sortOrder,
      content_markdown: s.markdown,
    })),
    quizzes: quizRows,
    questions: questionRows,
    cards: cardRows,
    drills: drillRows,
  };
  await data.contentWrite.upsertLesson(write);

  // What the lesson no longer has.
  const conceptIds = lesson.concepts.map((c) => c.id);
  const staleSections = await data.contentWrite.deleteMissing(resourceId, 'sections', sections.map((s) => s.id));
  const staleQuizzes = await data.contentWrite.deactivateMissing(resourceId, 'quizzes', sections.map((s) => s.id), quizRows.map((r) => r.id));
  const staleQuestions = await data.contentWrite.deactivateMissing(resourceId, 'questions', conceptIds, questionRows.map((r) => r.id));
  const staleCards = await data.contentWrite.deactivateMissing(resourceId, 'cards', conceptIds, cardRows.map((r) => r.id));
  const staleDrills = await data.contentWrite.deleteMissing(resourceId, 'drills', lesson.drills.map((d) => d.id));

  // Owner: mastery level 1 (never lowered) so the cards join the review deck.
  // Off for a content pack: nothing of the owner's is touched.
  let raisedCount = 0;
  let enrolledCount = 0;
  let duplicateCount = 0;
  if (enrollCards) {
    const owner = await pickOwner(data, args.userId);
    console.log(`  owner: ${owner.id} (${owner.label})`);

    // What the owner already has in the deck, by id and by content (any lesson).
    const enrolled = await data.contentWrite.enrolledCards(owner.id);
    const enrolledKeys = new Set(enrolled.cards.map((c) => cardContentKey(c)));
    const { enroll, duplicates } = selectCardsToEnroll(
      cardRows.map((c) => ({ id: c.id, key: cardContentKey(c) })), enrolled.ids, enrolledKeys,
    );
    duplicateCount = duplicates.length;
    const result = await data.contentWrite.enrollOwner(owner.id, resourceId, conceptIds, enroll.map((c) => c.id));
    raisedCount = result.raised;
    enrolledCount = result.enrolled;
  }

  console.log([
    `Done: ${resourceId}`,
    `  concepts ${conceptIds.length} · sections ${sections.length} · quizzes ${quizRows.length} · open ${questionRows.length} · cards ${cardRows.length}`,
    `  drills ${drillRows.length} (${uploaded} with audio uploaded to ${AUDIO_STORE}; ${timed} with phrase timings)`,
    `  deactivated stale: quizzes ${staleQuizzes}, questions ${staleQuestions}, cards ${staleCards}; deleted stale: sections ${staleSections}, drills ${staleDrills}`,
    enrollCards
      ? `  owner progress raised to 1 on ${raisedCount} concepts; ${enrolledCount} cards enrolled in review; ${duplicateCount} skipped as duplicates of cards already in the deck`
      : '  review enrollment off (enroll_cards: false or --no-enroll): owner progress and review deck untouched',
    `  open: /learn/${resourceId} · practice: /resource/${resourceId}/practice`,
  ].join('\n'));
}

async function main() {
  loadEnv({ path: '.env' });
  loadEnv({ path: '.env.local', override: true });
  await seedLesson(parseArgs(process.argv.slice(2)));
}

/** Run only as a command, not when a test imports seedLesson. */
function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry);
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
