import { describe, expect, it } from 'vitest';
import { candidateAskedToStop, countAnswers, interviewEarlyCloseNote } from '../early-close';

const answer = (text: string) => ({ role: 'user', text });
const asked = (text: string) => ({ role: 'model', text });

describe('interview early close', () => {
  it('sends the interviewer back before the depth questions are answered (2026-12-09: Level 1 closed at six minutes)', () => {
    const note = interviewEarlyCloseNote({ answers: 4, questions: 6, lastCandidateText: 'I used row level security on every table.' });
    expect(note).toContain('4 of the 6');
    expect(note).toContain('Do not say "interview complete"');
  });

  it('lets the closing stand once the questions are answered', () => {
    expect(interviewEarlyCloseNote({ answers: 6, questions: 6, lastCandidateText: 'That was the last part.' })).toBeNull();
  });

  it('lets the closing stand when the candidate asks to stop, in English or Spanish', () => {
    for (const t of ["Let's stop here, thanks.", 'I want to finish now', 'terminemos acá', 'Can we end the interview?']) {
      expect(candidateAskedToStop(t)).toBe(true);
      expect(interviewEarlyCloseNote({ answers: 1, questions: 6, lastCandidateText: t })).toBeNull();
    }
  });

  it('a plain yes or okay is not a request to stop', () => {
    for (const t of ['Yes.', 'Okay, sure.', 'Sí, dale']) expect(candidateAskedToStop(t)).toBe(false);
  });

  it('counts only candidate lines with a few words', () => {
    const transcript = [asked('Tell me about you.'), answer('Okay.'), answer('I build full-stack products with React and Postgres.'), asked('Why?'), answer('Because the users needed it fast.')];
    expect(countAnswers(transcript)).toBe(2);
  });
});
