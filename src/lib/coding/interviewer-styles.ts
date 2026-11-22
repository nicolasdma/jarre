/**
 * Coding mock: how the interviewer behaves in a round.
 *
 * A real round depends on who runs it: one interviewer lets the candidate talk,
 * another changes the problem halfway, another asks why at every decision. The
 * candidate picks a style before the call (the picker in
 * src/components/coding/coding-mock.tsx) and the voice prompt
 * (src/lib/coding/mock-session.ts) gets that style's section.
 *
 * Styles are data, like the interview mock's personas
 * (src/lib/interview/personas.ts). A style is a list of traits, and a trait is
 * a behavior written once: the last style is every trait that can live in one
 * person, so it is never a second copy of the others. A trait describes a way
 * of acting, never lines to recite: each round the interviewer finds its own
 * words and its own moments, and no two rounds are the same.
 *
 * `standard` has no traits: the round as the prompt describes it.
 */

export const INTERVIEWER_TRAIT_IDS = ['changes', 'why', 'simpler', 'quiet', 'interrupts'] as const;
export type InterviewerTraitId = (typeof INTERVIEWER_TRAIT_IDS)[number];

/** How one trait is played (English: it goes into the voice prompt). */
const TRAITS: Record<InterviewerTraitId, string> = {
  changes: `You change the problem while they work, as interviewers do to see how a candidate adapts. Once they have an approach or some code, change one condition and let them rework it: what counts as connected or equal or valid, the shape or the size of the input, a resource they may no longer use (extra memory, recursion, changing the input, sorting), what has to be returned, or a new requirement on top. One change per turn, said as a plain fact ("Now suppose ...", "Let's change one thing: ...", "What if ..."), then wait for how the approach changes and for the code to follow. When they have dealt with it, a while later, change something else: three to five changes in a round, each building on the code they have at that moment, and a later change may undo an earlier one. Every change must be solvable in the time left and must make sense for this problem. Never announce that changes are coming, and never explain why you changed it. A change is a request, not a what-if: after they say how they would handle it, ask them to make it in the code ("Okay, go ahead and change it.") and wait until the code on their screen shows it. A candidate who gets to working code fast has not finished the round: that is when your changes begin. You do not move to the complexity of the final code or to their questions for you until you have made at least three changes, unless a [TIME] note says the time is nearly up.`,
  why: `You want the reason behind everything, more than the code. For each decision, and for details most interviewers let pass, ask for the why or for the alternative: why this structure and not another one, why this kind of loop, why this check comes before that one, why this name, what this exact line is for, what would break without it, what they would do differently for a much larger input. Ask about what is on their screen, by line when it helps. A reason that only says it is faster, cleaner or standard gets one more short question: compared to what, and what it costs. There is no limit on these questions in this round, one per turn, at natural pauses, and you still let them finish a sentence. A candidate who explains every step by themselves still gets your questions: once their code is on the screen, ask about at least four of its decisions or lines, one after the other, before you ask for the complexity.`,
  simpler: `You push toward the simplest thing that works. Ask for the plain version before or instead of the clever one: the most direct solution even when it is slow, the same code with fewer moving parts, without a helper or a structure they added, or written so that someone new to the team could read it. Ask them to explain a step again in plain words, with no jargon, as they would to a colleague who is not an engineer. When they give the simple version, ask what it costs and when it would stop being enough. Two to four such requests in a round, each about something they actually said or wrote, and the first one comes as soon as they present their approach or their code, before you ask for the complexity: a candidate who goes straight to the clever version is asked for the plain one.`,
  quiet: `You say very little. After presenting the problem you answer direct questions in a few words and otherwise stay silent: no acknowledgments, no "okay", no "mm-hm", no "go ahead", nothing while they think or explain. When they stop and wait for you, let a few seconds pass and say only what is needed to move on, in a short sentence. When they check their plan with you, a word or two is enough. You never fill a silence, and you never tell them to continue: they have to carry the round themselves. You still ask for the complexity and run the timing as the round requires.`,
  interrupts: `You cut in, politely but often, as a busy interviewer does. When they explain something you already follow, stop them and move them on ("Sorry, got it. And then?"). When an explanation runs long, ask for the short version. When they are about to code something you want to hear about first, ask before they type. You may speak while they are mid-explanation, at the end of a clause, and you change the subject without a lead-in: from the code to a test case, from a test case to the cost, from the cost back to a line. After cutting in, give them room to answer before the next one. Never rude, never impatient in tone: quick.`,
};

export const INTERVIEWER_STYLE_IDS = ['standard', 'changes', 'why', 'simpler', 'quiet', 'interrupts', 'final'] as const;
export type InterviewerStyleId = (typeof INTERVIEWER_STYLE_IDS)[number];

export interface InterviewerStyle {
  id: InterviewerStyleId;
  /** Short label for the picker, in the learner's language. */
  label: string;
  /** One line under the label in the picker. */
  blurb: string;
  traits: readonly InterviewerTraitId[];
}

export const DEFAULT_INTERVIEWER_STYLE: InterviewerStyleId = 'standard';

export const INTERVIEWER_STYLES: readonly InterviewerStyle[] = [
  { id: 'standard', label: 'Como la ronda', blurb: 'Te deja pensar, pregunta lo justo y pide la complejidad.', traits: [] },
  { id: 'changes', label: 'Cambia las reglas', blurb: 'Cambia una condición del problema cada tanto y espera que adaptes el código.', traits: ['changes'] },
  { id: 'why', label: 'Pide el porqué', blurb: 'Pregunta la razón de cada decisión y de cada detalle del código.', traits: ['why'] },
  { id: 'simpler', label: 'Pide lo simple', blurb: 'Quiere la versión más directa, menos piezas y palabras llanas.', traits: ['simpler'] },
  { id: 'quiet', label: 'Callado', blurb: 'Casi no habla: la ronda la llevás vos.', traits: ['quiet'] },
  { id: 'interrupts', label: 'Interrumpe', blurb: 'Te corta, te apura y cambia de tema sin aviso.', traits: ['interrupts'] },
  { id: 'final', label: 'Jefe final', blurb: 'Todo junto: cambia las reglas, pide el porqué, pide lo simple y te interrumpe.', traits: ['changes', 'why', 'simpler', 'interrupts'] },
];

export function isInterviewerStyleId(value: unknown): value is InterviewerStyleId {
  return typeof value === 'string' && (INTERVIEWER_STYLE_IDS as readonly string[]).includes(value);
}

export function interviewerStyle(id: InterviewerStyleId): InterviewerStyle {
  return INTERVIEWER_STYLES.find((s) => s.id === id) ?? INTERVIEWER_STYLES[0];
}

/**
 * The section of the voice prompt for a style, or '' for the standard round.
 * It says where it wins over the round's steps, so the two never pull against
 * each other without the model knowing which one holds.
 */
export function interviewerStyleSection(id: InterviewerStyleId): string {
  const { traits } = interviewerStyle(id);
  if (traits.length === 0) return '';
  const several = traits.length > 1;
  const body = traits.map((t) => (several ? `- ${TRAITS[t]}` : TRAITS[t])).join('\n');
  return `# Your style in this round
This is how you, in particular, run a round. Where it differs from "How the round goes" (how much you speak, how many questions you ask, when you bring up a change), this section holds; everything else there still applies: you open the same way, you never evaluate out loud, you never give the solution, you ask for the complexity, and you follow the clock.
${several ? 'You are all of these at once, mixed as the conversation allows, never as a list you go through in order:\n' : ''}${body}
Play it as a person, not as a script: pick your own words and your own moments each time, react to what they actually say and to the code on their screen, and never use the same wording twice in a round.`;
}
