import { describe, expect, it } from 'vitest';
import { sanitizeClientDiag } from '../session-diag';
import { SessionTimeline } from '../session-timeline';
import { textHash } from '../text-hash';

/**
 * What an interview mock leaves in voice_sessions.client_diag: the setup that
 * was chosen, which instruction ran, and what the runtime did during the call
 * (a closing the gate refused, a line the recognizer lost). 2026-12-09: the
 * refusals of the end gate were a browser log line and nothing else.
 */
describe('interview session diagnostics', () => {
  it('keeps the setup, the instruction hash and the runtime events through the server sanitizer', () => {
    const timeline = new SessionTimeline(0);
    Object.assign(timeline.facts, {
      model: 'gemini-3.8-live',
      promptVersion: 'interview-2026-12-08b-learner/guided',
      instructionHash: textHash('# Who you are\nYou play Josh.'),
      persona: 'engineering-manager',
      style: 'guided',
      depth: 3,
      curveballs: 'price-pushback,why-leave',
    });
    timeline.mark('end_refused', { elapsedS: 362, answers: 5, questions: 12 }, 362_000);
    timeline.mark('lang_lost', { lines: 1 }, 400_000);
    timeline.mark('agenda_move', { q: 6, move: 'follow_up', why: 'opened_topic', followUps: 2 }, 410_000);

    const stored = sanitizeClientDiag(JSON.parse(JSON.stringify(timeline.toDiag('disconnect'))));
    expect(stored?.counters).toMatchObject({
      persona: 'engineering-manager',
      style: 'guided',
      depth: 3,
      promptVersion: 'interview-2026-12-08b-learner/guided',
      curveballs: 'price-pushback,why-leave',
      endReason: 'disconnect',
    });
    expect(stored?.counters.instructionHash).toMatch(/^[0-9a-f]{16}$/);
    expect(stored?.events).toEqual([
      { k: 'end_refused', t: 362_000, elapsedS: 362, answers: 5, questions: 12 },
      { k: 'lang_lost', t: 400_000, lines: 1 },
      { k: 'agenda_move', t: 410_000, q: 6, move: 'follow_up', why: 'opened_topic', followUps: 2 },
    ]);
  });

  it('a full timeline drops a routine event before a refused closing', () => {
    const timeline = new SessionTimeline(0);
    for (let i = 0; i < 300; i++) timeline.mark('turn_complete', {}, i);
    timeline.mark('end_refused', { answers: 3, questions: 6 }, 1000);
    const events = timeline.toDiag('disconnect').events as { k: string }[];
    expect(events).toHaveLength(300);
    expect(events.at(-1)?.k).toBe('end_refused');
  });
});
