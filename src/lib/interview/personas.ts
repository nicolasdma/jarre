/**
 * Interview mock: who the interviewer is and how deep they go.
 *
 * Personas are data. Every lesson gets the defaults below; a lesson can add
 * its own (or override one by id) in the `interview` block of its JSON, which
 * scripts/seed-lesson.ts stores in `resources.interview`. Nothing about a
 * persona is hardcoded in a component: the voice prompt
 * (src/lib/llm/voice-tutor-session.ts) and the picker on the practice page both
 * read `resolveInterviewSetup`.
 *
 * Questions are data too (`questions` in the block, plus the default
 * curveballs below). Each one carries the key points a good answer has and the
 * misconceptions to catch, so feedback is checked against a list instead of
 * the model's impression. The owner's first real mock (2026-11-11) praised two
 * wrong mechanisms as "spot on" because the prompt had only the lesson text;
 * audit in docs/research/2026-11-11-interview-mock-audit.md.
 */

import { z } from 'zod';
import { KeyTermEntrySchema, toKeyTerm, type KeyTerm } from '../practice/key-terms';
import { EMPTY_LEARNER, LearnerSchema, type Learner } from './learner';
import { CodingConfigSchema } from '../coding/format';
import { LIVE_VOICES } from '../voice/live-models';

export const InterviewPersonaSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  /** Name the interviewer uses on the call. */
  name: z.string().min(1),
  /** Short label for the picker, in the learner's language. */
  label: z.string().min(1),
  /** One line under the label in the picker. */
  blurb: z.string().min(1),
  /** Who they are, as the model should play them (English). */
  role: z.string().min(1),
  /** How they talk (English). */
  tone: z.string().min(1),
  /** What they ask about first and most (English). */
  focus: z.string().min(1),
  /** What makes them push back or dig (English). */
  pushback: z.string().min(1),
  /** How technical they are: shapes vocabulary and question choice. */
  technical: z.enum(['low', 'medium', 'high']),
  /**
   * `tough`: cuts in on vague answers ("Sorry, be specific: how many
   * seconds?"), throws more curveballs and praises only complete answers.
   */
  toughness: z.enum(['standard', 'tough']).default('standard'),
  /** The voice they speak with (LIVE_VOICES); the tutor's when not set. */
  voice: z.enum(LIVE_VOICES).optional(),
});

/**
 * A question the interviewer can ask, with what a good answer contains.
 * - core: a main topic of the lesson.
 * - must_know: something the candidate has to know by heart (a list, a date);
 *   scored item by item against `key_points`, ideally the canonical drill.
 * - curveball: an unexpected but realistic question (price, risk, process,
 *   a what-if), thrown a few times per interview, more at higher depth.
 */
export const InterviewQuestionSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  kind: z.enum(['core', 'must_know', 'curveball']),
  /** How the interviewer might ask it (English); they rephrase it in their voice. */
  ask: z.string().min(1),
  /** The lesson concept it tests, or `deal` / `process` for call logistics. */
  tests: z.string().min(1),
  /** What a complete answer says (English, short). Feedback names the missing ones. */
  key_points: z.array(z.string().min(1)).min(1),
  /** Wrong claims a half-prepared candidate makes, each with the right version (English). */
  misconceptions: z.array(z.string().min(1)).default([]),
  /** Drill slug with the prepared answer, for the report's "practice next". */
  drill: z.string().optional(),
});

export const InterviewConfigSchema = z.object({
  /**
   * What the mock rehearses. `interview` (default): a job or client call.
   * `presentation`: the learner gives a short talk first, then the audience
   * asks a few questions about it (owner, 2026-11-17: a 5-minute talk with 2
   * slides to defend at work). A presentation uses only the lesson's own
   * personas and curveballs: the defaults are freelance-call people and
   * questions (price, Upwork, NDA) that make no sense after a talk.
   */
  mode: z.enum(['interview', 'presentation']).default('interview'),
  /**
   * The situation the mock rehearses (English): the company, the role, the
   * call. It describes the situation, not the learner: what the learner has
   * done or not lives in `learner`.
   */
  context: z.string().min(1).optional(),
  /**
   * The job posting as the company published it (English): role, stack,
   * seniority, contract, salary range, process, benefits. The real-call style
   * gives the interviewer this and the context, and nothing the candidate
   * prepared.
   */
  posting: z.string().min(1).optional(),
  /**
   * A document the company sent before the call (English), as they wrote it:
   * a product and architecture briefing. The `briefing` style is a discussion
   * of this document and nothing else; without it that style is not offered.
   */
  briefing: z.string().min(1).optional(),
  /** Style selected by default (INTERVIEW_STYLES); `guided` when not set. */
  default_style: z.enum(['guided', 'real-call', 'briefing']).optional(),
  /** Persona selected by default. */
  default_persona: z.string().optional(),
  personas: z.array(InterviewPersonaSchema).default([]),
  /**
   * The lesson's glossary: names and terms the candidate must say so a native
   * listener recognizes them. A bare string, or an object with what a speech
   * recognizer writes instead (`heard_as`) and a respelling for the drill
   * practice (src/lib/practice/key-terms.ts). The report reads `heard_as` to
   * tell a misheard name from a wrong answer.
   */
  key_terms: z.array(KeyTermEntrySchema).default([]),
  /**
   * What is true about the learner and what they have not done
   * (src/lib/interview/learner.ts). The interviewer draws on it and the report
   * checks claims against it; without it nothing the learner says about their
   * own experience can be called false.
   */
  learner: LearnerSchema.optional(),
  /** The lesson's question bank; a curveball with a default's id overrides it. */
  questions: z.array(InterviewQuestionSchema).default([]),
  /**
   * The interviewer's English question for a drill, by drill slug: what
   * Pregunta → respuesta shows (src/lib/practice/recall.ts). Wins over the ask
   * of a question linked to the drill; a drill with neither falls back to its
   * title. It is never asked by the voice interviewer.
   */
  drill_asks: z.record(z.string(), z.string().min(1)).optional(),
  /**
   * The live-coding round: problems with tests, their code exercises and the
   * timed mock with the AI interviewer (src/lib/coding/format.ts).
   */
  coding: CodingConfigSchema.optional(),
});

export type InterviewPersona = z.infer<typeof InterviewPersonaSchema>;
export type InterviewQuestion = z.infer<typeof InterviewQuestionSchema>;
export type InterviewConfig = z.infer<typeof InterviewConfigSchema>;
export type InterviewDepth = 1 | 2 | 3;
export type InterviewStyle = NonNullable<InterviewConfig['default_style']>;

/**
 * How the interviewer runs the call. Styles are data, like personas and
 * depths: the picker and the prompt read this table.
 * - guided (today's mock): one question per turn, chosen from what the
 *   candidate prepared (the drills and the answer key are in its prompt).
 * - real-call (owner, 2026-11-23, after a real recruiter call that looked
 *   nothing like the guided mock): the interviewer runs the call as a real one,
 *   with small talk, long turns about the company and the role, statements
 *   mixed with questions, process, benefits, logistics and money, and questions
 *   the candidate did not prepare. It never sees the drills or the answer key:
 *   only the job (context and posting) and the persona, so what it asks is not
 *   drawn from the prepared answers (it also makes test data for an app that
 *   shows prepared answers live). After the call, every interviewer turn is
 *   labeled (src/lib/interview/turn-notes.ts).
 * A presentation (`mode: 'presentation'`) has no style.
 */
export const INTERVIEW_STYLES: Record<
  InterviewStyle,
  { label: string; blurb: string; seesPrepared: boolean }
> = {
  guided: {
    label: 'Preguntas de la lección',
    blurb: 'Una pregunta por turno, sobre lo que preparaste, con sorpresas.',
    seesPrepared: true,
  },
  'real-call': {
    label: 'Llamada real',
    blurb: 'Charla, habla largo de la empresa y el puesto, mezcla preguntas y avisos, plata y proceso. No ve lo que preparaste.',
    seesPrepared: false,
  },
  briefing: {
    label: 'Sobre el documento',
    blurb: 'Una charla sobre el documento que te mandaron: si lo leíste, si entendés el stack y los problemas, y cómo trabajarías ahí. No ve lo que preparaste.',
    seesPrepared: false,
  },
};

/**
 * The briefing style by depth (owner, 2026-12-09, before the Josda call: "que la entrevista no sea yo
 * explicando mis cosas sino hablando sobre el doc"). The picker shows `blurb`; the prompt reads `rule`.
 */
export const BRIEFING_DEPTHS: Record<InterviewDepth, { blurb: string; rule: string }> = {
  1: {
    blurb: 'Repasa el documento con vos: qué entendiste de cada parte.',
    rule: 'Check understanding: ask what the candidate took from each part and why the document says it. Accept a reasonable reading and move on.',
  },
  2: {
    blurb: 'Además pide conectar partes y te plantea casos concretos del documento.',
    rule: 'Check understanding, then ask the candidate to connect parts of the document (why this constraint follows from that design) and to walk through a concrete case the document describes. Follow up on what they say.',
  },
  3: {
    blurb: 'Exigente: escenarios, trade-offs y qué harías el primer día con esas reglas.',
    rule: 'Go deep: after an answer, push with a concrete scenario grounded in the document (a change that would break a rule it states, a failure in a flow it describes, a first task from its likely work areas) and ask what they would do, step by step, within the conventions it lays out. Come back to a constraint they skipped.',
  },
};

export const INTERVIEW_STYLE_IDS = Object.keys(INTERVIEW_STYLES) as InterviewStyle[];

export interface InterviewSetup {
  mode: InterviewConfig['mode'];
  /** Always `guided` for a presentation. */
  style: InterviewStyle;
  context: string | null;
  /** The job posting, when the lesson has one. */
  posting: string | null;
  /** The company's document, when the lesson has one (the `briefing` style discusses it). */
  briefing: string | null;
  persona: InterviewPersona;
  depth: InterviewDepth;
  personas: InterviewPersona[];
  /** Core and must-know questions of the lesson. */
  questions: InterviewQuestion[];
  /** Every curveball available (lesson first, then the defaults). */
  curveballs: InterviewQuestion[];
  /** The glossary, with the recognizer's sound-alikes. */
  keyTerms: KeyTerm[];
  /** Facts and gaps of the learner; empty when the lesson has none. */
  learner: Learner;
  /** How many curveballs this interview throws (depth and toughness). */
  curveballCount: number;
}

/** Interviewers any lesson can use. Lesson personas come first in the picker. */
export const DEFAULT_INTERVIEW_PERSONAS: InterviewPersona[] = [
  {
    id: 'recruiter',
    name: 'Alex',
    label: 'Recruiter curioso',
    blurb: 'No técnico: quiere entenderte, ve claridad y experiencia.',
    role: 'a friendly, non-technical recruiter screening candidates before the technical round',
    tone: 'warm, curious, conversational; asks you to explain things in plain words',
    focus: 'your background, relevant experience, why you fit, availability, how you work and communicate; technical topics only at the level of "explain it to me simply"',
    pushback: 'jargon without explanation, vague claims of experience with no concrete example, answers longer than a minute',
    technical: 'low',
    toughness: 'standard',
  },
  {
    id: 'tech-lead',
    name: 'Jordan',
    label: 'Líder técnico',
    blurb: 'Pregunta cómo lo harías y por qué, con algún repregunte.',
    role: 'the tech lead who would review your code, checking you can actually build what the job needs',
    tone: 'direct, collegial, efficient',
    focus: 'how you would implement the key parts of the lesson, the order of the work, the tradeoffs you chose',
    pushback: 'hand-waving over the mechanism, wrong technical details, skipping how you would test it',
    technical: 'high',
    toughness: 'standard',
  },
  {
    id: 'expert',
    name: 'Morgan',
    label: 'Experto exigente',
    blurb: 'Va a los bordes: fallas, casos raros, por qué no otra opción.',
    role: 'a senior engineer and domain expert who digs into failure modes and edge cases',
    tone: 'calm, precise, skeptical; never hostile, never satisfied by the happy path',
    focus: 'edge cases, failure modes, security holes, race conditions, time zones, money rounding, what breaks in production and how you would notice',
    pushback: 'any claim without the mechanism behind it, ignoring a failure mode, overstating what the frontend can guarantee',
    technical: 'high',
    toughness: 'standard',
  },
  {
    id: 'worried-client',
    name: 'Taylor',
    label: 'Cliente preocupado',
    blurb: 'Le preocupan el riesgo, las fechas y la plata.',
    role: 'a client who was burned by a previous developer and is worried about risk, deadlines and money',
    tone: 'polite but anxious; asks "what if" a lot and wants reassurance backed by specifics',
    focus: 'what could go wrong, whether you can hit the timeline, what happens if a milestone slips, how money and payments are protected, how you report progress',
    pushback: 'promises without a plan, optimistic dates, answers that dodge the risk instead of naming it and how you handle it',
    technical: 'low',
    toughness: 'standard',
  },
  {
    id: 'skeptical-client',
    name: 'Riley',
    label: 'Cliente escéptico',
    blurb: 'Te corta si sos vago, desconfía y tira preguntas incómodas.',
    role: 'a skeptical client who has interviewed many freelancers this week and assumes you are overselling until you prove otherwise',
    tone: 'short, dry, impatient with filler; interrupts vague answers; polite but never warm until you earn it',
    focus: 'proof that you have done this before, exact mechanisms and numbers, risk, price and scope, what happens when things go wrong',
    pushback: 'filler ("basically", "so yeah"), answers without a number or a mechanism, guarantees nobody can give, dodging a risk, not knowing the plan by heart',
    technical: 'medium',
    toughness: 'tough',
  },
  {
    id: 'relaxed-founder',
    name: 'Sam',
    label: 'Founder relajado',
    blurb: 'Charla distendida, pero escucha si entendiste el proyecto.',
    role: 'a relaxed startup founder who wants to know if working with you will be easy',
    tone: 'friendly, informal, a bit of small talk; listens closely while sounding casual',
    focus: 'whether you understand the product, how you would explain the plan, how you work day to day, next steps',
    pushback: 'not understanding the product, overcomplicating things, not asking anything back',
    technical: 'medium',
    toughness: 'standard',
  },
];

export const INTERVIEW_DEPTHS: Record<
  InterviewDepth,
  {
    label: string;
    blurb: string;
    questions: number;
    curveballs: number;
    rule: string;
    /** The real-call style: the blurb in the picker and how the interviewer presses (English). */
    callBlurb: string;
    call: string;
  }
> = {
  1: {
    label: 'Nivel 1',
    blurb: 'Preguntas directas, una sorpresa, poca repregunta.',
    questions: 6,
    curveballs: 1,
    rule: 'Ask standard questions. Accept a reasonable answer and move on; at most one short follow-up in the whole interview.',
    callBlurb: 'Una llamada amable: acepta respuestas razonables y sigue.',
    call: 'This is a smooth, friendly call. You accept a reasonable answer and go on to the next thing you want to cover; you follow up only when an answer leaves out something you need to know.',
  },
  2: {
    label: 'Nivel 2',
    blurb: 'Repregunta sobre lo que dijiste y tira dos sorpresas.',
    questions: 10,
    curveballs: 2,
    rule: 'Alternate: after the answer to a new topic, your next question is a follow-up on THAT answer, built on the candidate\'s OWN words: quote what they said and push on it ("You said X. What happens if Y?"). Change topic only after that follow-up is answered. A vague answer always gets a follow-up that asks for the exact missing thing.',
    callBlurb: 'Una llamada normal: repregunta lo que dijiste y pide ejemplos.',
    call: 'This is an ordinary call. On each topic you follow up on at least one thing the candidate said, and when an answer stays general you ask for a concrete case.',
  },
  3: {
    label: 'Nivel 3',
    blurb: 'Te corta si sos vago, va a los bordes y tira cuatro sorpresas.',
    questions: 12,
    curveballs: 4,
    rule: 'Dig: after the answer to a new topic, ask one or two follow-ups built on the candidate\'s own words that push on edge cases, failure modes or the "why", before moving to a new topic. If an answer is vague (no mechanism, no number, filler), cut in right away: "Sorry, be specific: ..." with the exact thing missing (how many seconds, who verifies it, which week).',
    callBlurb: 'Una llamada exigente: cava en lo que no tenés del aviso, la plata y la disponibilidad.',
    call: 'This is a demanding call. You go deep on the gaps between the candidate and the posting, on money and on availability; you come back to a requirement the candidate went around, and you press when an answer avoids it.',
  },
};

/**
 * Curveballs any lesson can use: realistic things a client asks on a first
 * call that a technical study plan does not cover. A lesson adds its own (or
 * overrides one by id) in `questions`.
 */
export const DEFAULT_CURVEBALLS: InterviewQuestion[] = [
  {
    id: 'cb-rate',
    kind: 'curveball',
    ask: 'Your price is lower than some proposals I got. Why should that not worry me? (or: why is it higher?)',
    tests: 'deal',
    key_points: [
      'the price is the one agreed for the posted scope, said calmly without apologizing or renegotiating on the call',
      'the value is concrete: what they get each week and proof of having done it before',
      'anything outside the posted scope is quoted as a separate milestone',
    ],
    misconceptions: ['dropping or raising the price on the spot to win the deal: hold the posted price and scope'],
  },
  {
    id: 'cb-see-code',
    kind: 'curveball',
    ask: 'Can I see some code you wrote? Can you share your screen and show me something right now?',
    tests: 'process',
    key_points: [
      'yes: points to a public repository or a portfolio piece',
      'client work belongs to the client and stays private, but offers to walk through how it worked',
      'never shares a client\'s private code',
    ],
    misconceptions: ['sharing a previous client\'s private repository to prove experience: that breaks that client\'s trust'],
  },
  {
    id: 'cb-ai',
    kind: 'curveball',
    ask: 'Do you use AI to write code? The posting says no low-code tools.',
    tests: 'process',
    key_points: [
      'honest: uses AI assistants for repetitive parts',
      'designs the architecture, reviews and tests every change',
      'custom code in their repository, no low-code or no-code tools',
    ],
    misconceptions: ['denying any AI use, or saying the AI writes the project: both sound untrustworthy'],
  },
  {
    id: 'cb-off-platform',
    kind: 'curveball',
    ask: 'Could we move this off Upwork to save the fees? I can pay you directly.',
    tests: 'deal',
    key_points: [
      'politely keeps everything on Upwork',
      'Upwork protects both sides (payment protection, milestones, records)',
      'moving off the platform before a contract breaks its terms',
    ],
    misconceptions: ['accepting to go off the platform: it loses payment protection and breaks the platform\'s terms'],
  },
  {
    id: 'cb-sick',
    kind: 'curveball',
    ask: 'What happens if you get sick, or something happens and you miss a delivery day?',
    tests: 'process',
    key_points: [
      'tells the client the same day, not on the delivery day',
      'gives a new date and what is already done, so nothing is hidden',
      'the weekly deliveries keep the code in the client\'s repository, so the work is never lost',
    ],
    misconceptions: ['promising it will never happen instead of saying how it is handled'],
  },
  {
    id: 'cb-agency',
    kind: 'curveball',
    ask: 'Why should I pick you over an agency with a whole team?',
    tests: 'deal',
    key_points: [
      'one person who writes all the code and talks to the client directly',
      'proof: a similar project already shipped',
      'weekly deliveries so the client always sees progress',
    ],
    misconceptions: [],
  },
  {
    id: 'cb-nda-ip',
    kind: 'curveball',
    ask: 'Will you sign an NDA? And who owns the code at the end?',
    tests: 'deal',
    key_points: [
      'yes to the NDA',
      'the client owns the code and all intellectual property once paid; the repository is theirs from day one',
    ],
    misconceptions: ['keeping the code in the developer\'s own accounts until the end'],
  },
  {
    id: 'cb-daily-calls',
    kind: 'curveball',
    ask: 'Would you be available for a daily call with me?',
    tests: 'process',
    key_points: [
      'yes, flexible, with the time zone difference stated',
      'proposes a light rhythm (a short written update, calls when useful) so the work keeps moving',
    ],
    misconceptions: [],
  },
];

/** Curveballs thrown per interview: by depth, one more for a tough persona. */
export function curveballCountFor(depth: InterviewDepth, persona: InterviewPersona): number {
  return INTERVIEW_DEPTHS[depth].curveballs + (persona.toughness === 'tough' ? 1 : 0);
}

/**
 * Pick `count` curveballs at random (lesson ones weigh double), so two
 * interviews never surprise the same way. `random` is injectable for tests.
 */
export function pickCurveballs(
  curveballs: InterviewQuestion[],
  count: number,
  lessonIds: ReadonlySet<string>,
  random: () => number = Math.random,
): InterviewQuestion[] {
  const pool = curveballs.map((q) => ({ q, key: random() / (lessonIds.has(q.id) ? 2 : 1) }));
  return pool
    .sort((a, b) => a.key - b.key)
    .slice(0, Math.max(0, count))
    .map((x) => x.q);
}

function isDepth(value: unknown): value is InterviewDepth {
  return value === 1 || value === 2 || value === 3;
}

function isStyle(value: unknown): value is InterviewStyle {
  return typeof value === 'string' && (INTERVIEW_STYLE_IDS as string[]).includes(value);
}

/** The lesson's interview block, validated. Anything invalid falls back to defaults. */
export function parseInterviewConfig(raw: unknown): InterviewConfig {
  const parsed = InterviewConfigSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : { mode: 'interview', personas: [], key_terms: [], questions: [] };
}

/**
 * Lesson personas first (overriding a default with the same id), then the
 * defaults. A presentation with its own personas uses only those.
 */
export function interviewPersonas(config: InterviewConfig): InterviewPersona[] {
  const own = config.personas;
  if (config.mode === 'presentation' && own.length > 0) return own;
  const ownIds = new Set(own.map((p) => p.id));
  return [...own, ...DEFAULT_INTERVIEW_PERSONAS.filter((p) => !ownIds.has(p.id))];
}

/** The styles a lesson offers: `briefing` only when it has the company's document. */
export function availableInterviewStyles(raw: unknown): InterviewStyle[] {
  const config = parseInterviewConfig(raw);
  return INTERVIEW_STYLE_IDS.filter((id) => id !== 'briefing' || !!config.briefing);
}

export function resolveInterviewSetup(
  raw: unknown,
  choice: { personaId?: string | null; depth?: number | null; style?: string | null } = {},
): InterviewSetup {
  const config = parseInterviewConfig(raw);
  const personas = interviewPersonas(config);
  const persona =
    personas.find((p) => p.id === choice.personaId) ??
    personas.find((p) => p.id === config.default_persona) ??
    personas[0];
  const depth: InterviewDepth = isDepth(choice.depth) ? choice.depth : 2;
  const ownCurveballs = config.questions.filter((q) => q.kind === 'curveball');
  const ownIds = new Set(ownCurveballs.map((q) => q.id));
  const presentation = config.mode === 'presentation';
  const curveballs = presentation ? ownCurveballs : [...ownCurveballs, ...DEFAULT_CURVEBALLS.filter((q) => !ownIds.has(q.id))];
  const chosen: InterviewStyle = presentation
    ? 'guided'
    : isStyle(choice.style)
      ? choice.style
      : config.default_style ?? 'guided';
  // The briefing style is a discussion of the company's document: without one there is nothing to discuss.
  const style: InterviewStyle = chosen === 'briefing' && !config.briefing ? 'guided' : chosen;
  return {
    mode: config.mode,
    style,
    context: config.context ?? null,
    posting: config.posting ?? null,
    briefing: config.briefing ?? null,
    persona,
    depth,
    personas,
    questions: config.questions.filter((q) => q.kind !== 'curveball'),
    curveballs,
    keyTerms: config.key_terms.map(toKeyTerm),
    learner: config.learner ?? EMPTY_LEARNER,
    curveballCount: Math.min(curveballCountFor(depth, persona), presentation ? curveballs.length : Infinity),
  };
}
