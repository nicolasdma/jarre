/**
 * Whether the interviewer may close a voice mock yet.
 *
 * The interviewer ends the call on its own words ("interview complete", after
 * "about N questions"), and nothing checked that count: it counts follow-ups,
 * curveballs and its own acknowledgments, so a Level 1 mock (6 questions)
 * closed at about six minutes with five or six answers. The owner, 2026-12-09,
 * three hours before a real interview: "jarre sigue terminando de golpe".
 *
 * Now the closing counts only when the candidate has answered the depth's
 * questions, or asked to stop. Otherwise the session sends the interviewer
 * back to work with a note (use-voice-session.ts, `endGate`). The candidate can
 * always end with Terminar.
 */

/** The candidate asks to stop, in English or Spanish. Plain "ok" or "yes" is not a request. */
const CANDIDATE_ASKS_TO_STOP =
  /\b(let'?s (stop|finish|end|wrap( it)? up)|(i want|i'?d like) to (stop|finish|end)|stop (here|now|the interview)|end the (interview|call)|that'?s enough|we can (stop|finish|end)|terminemos|terminamos|quiero (terminar|parar|cortar)|cortemos|paremos|basta)\b/i;

export function candidateAskedToStop(text: string | null | undefined): boolean {
  return !!text && CANDIDATE_ASKS_TO_STOP.test(text);
}

/** Answers that count: a line of the candidate with a few words, not a "yes" or an "okay". */
export function countAnswers(transcript: readonly { role: string; text: string }[]): number {
  return transcript.filter((l) => l.role === 'user' && l.text.trim().split(/\s+/).length >= 4).length;
}

/**
 * The note that sends the interviewer back, or null when the closing stands.
 * `questions` is the depth's count (INTERVIEW_DEPTHS).
 */
export function interviewEarlyCloseNote(input: {
  answers: number;
  questions: number;
  lastCandidateText: string | null | undefined;
}): string | null {
  const { answers, questions, lastCandidateText } = input;
  if (candidateAskedToStop(lastCandidateText)) return null;
  if (answers >= questions) return null;
  return `[System note, not from the candidate] The call is not over: the candidate has answered ${answers} of the ${questions} questions this interview has, and did not ask to stop. Do not say "interview complete". Say one short natural line such as "Actually, I have a few more questions, if you have the time." and ask your next question, in character, as before.`;
}
