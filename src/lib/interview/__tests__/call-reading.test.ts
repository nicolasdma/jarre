import { describe, expect, it } from 'vitest';
import fixture from './fixtures/real-call-misheard.json';
import { resolveInterviewSetup } from '../personas';
import { buildCallReadingMessages, readingProblem, SCORED_KINDS, sectionsForReading, settleReading, trimRepair, type TimedTranscriptLine } from '../call-reading';

const setup = resolveInterviewSetup(fixture.interview, { personaId: 'expert', depth: 1, style: 'real-call' });
const transcript = fixture.transcript as TimedTranscriptLine[];
const { drills } = fixture;
const read = (raw: unknown = fixture.reading) => settleReading(raw, { setup, drills, transcript });

describe('call reading (steps A and B)', () => {
  it('asks the model for turns and recognition repairs, with the names, the keys and the rehearsed words, never the facts', () => {
    const { system, user } = buildCallReadingMessages({ setup, drills, transcript });
    expect(system).toContain('"repairs"');
    expect(system).toContain('never improve an answer');
    expect(user).toContain('pgvector (heard as: pg vector, p g vector)');
    expect(user).toContain('Tisko');
    expect(user).not.toContain('[labs.tisko]');
    expect(user).not.toContain('PDF to interactive lesson');
    expect(user).toContain('- hooks [curveball]: Which hook events do you use, and for what?');
    expect(user).toContain("and it's the guard that can deny a call");
    expect(user).toContain('L7 CANDIDATE: Yes, so Vanguard checks every file edit.');
    expect(user).toContain("L0 [T1] MORGAN: Hi there. Good to meet you. How's your day going so far?");
  });

  it('accepts the repairs the recognizer needed: a glossary sound-alike, fact names and rehearsed words', () => {
    const reading = read();
    expect(reading.repairs.map((r) => [r.heard, r.meant, r.why])).toEqual([
      ['Vanguard', 'the guard', 'rehearsed'],
      ['PG Vector', 'pgvector', 'glossary'],
      ['Bali', 'Palley', 'fact'],
      ['Ingest', 'Inngest', 'fact'],
      ['Disco', 'Tisko', 'fact'],
    ]);
    expect(reading.meant[7]).toContain('Yes, so the guard checks every file edit.');
    expect(reading.meant[13]).toContain('In Palley, the whole game ran on Postgres');
    expect(reading.meant[13]).toContain('I use Inngest, which is also durable workflows in a prototype called Tisko.');
    expect(reading.meant[13]).toContain("I learned Temporal's own syntax inside the first week");
    expect(reading.repairs.find((r) => r.meant === 'pgvector')?.say).toBe('pi-yi-VÉK-tor');
  });

  it('keeps only the words that differ when the model copies context around a repair (live run, 2026-12-08)', () => {
    expect(trimRepair('Vanguard checks every file edit', 'the guard checks every file edit')).toEqual({ heard: 'Vanguard', meant: 'the guard' });
    expect(trimRepair('In Bali, the whole game', 'In Palley, the whole game')).toEqual({ heard: 'Bali', meant: 'Palley' });
    expect(trimRepair('prototype called Disco.', 'prototype called Tisko.')).toEqual({ heard: 'Disco', meant: 'Tisko' });
    const reading = read({ turns: [], repairs: [{ line: 13, heard: 'I use Ingest, which', meant: 'I use Inngest, which', why: 'fact' }, { line: 7, heard: 'Vanguard checks every file edit', meant: 'the guard checks every file edit', why: 'rehearsed' }] });
    expect(reading.repairs.map((r) => [r.heard, r.meant])).toEqual([['Ingest', 'Inngest'], ['Vanguard', 'the guard']]);
  });

  it('refuses a repair that is not in the line, not on a candidate line, too long, or not alike', () => {
    const reading = read({
      turns: [],
      repairs: [
        { line: 13, heard: 'Kubernetes', meant: 'Tisko', why: 'fact' },
        { line: 0, heard: 'day', meant: 'Palley', why: 'fact' },
        { line: 13, heard: 'the whole game ran on', meant: 'Palley', why: 'fact' },
        { line: 13, heard: 'durable', meant: 'Inngest', why: 'fact' },
      ],
    });
    expect(reading.repairs).toEqual([]);
    expect(reading.rejected.map((r) => r.reason)).toEqual(['not_in_line', 'not_candidate', 'too_long', 'not_alike']);
    expect(reading.meant[13]).toBe(transcript[13].text);
  });

  it('marks as unclear a span that sounds like a word nothing in the call says, one per line, and changes nothing else', () => {
    const reading = read({
      turns: [],
      repairs: [
        { line: 11, heard: 'cleaner', meant: 'Kleener', why: 'context' },
        { line: 11, heard: 'preview', meant: 'Previu', why: 'context' },
      ],
    });
    expect(reading.repairs).toEqual([]);
    expect(reading.unclear).toEqual([{ line: 11, heard: 'cleaner' }]);
    expect(reading.rejected.map((r) => [r.heard, r.reason])).toEqual([['preview', 'second_unclear']]);
    expect(reading.meant[11]).toContain('In Gmail [unclear: "cleaner"] I built');
  });

  it('never repairs a name the candidate may have said: a real product heard as itself is not misheard', () => {
    const reading = read({ turns: [], repairs: [{ line: 11, heard: 'Gmail', meant: 'Gemail', why: 'context' }] });
    expect(reading.rejected.map((r) => r.reason)).toEqual(['swaps_names']);
    expect(reading.meant[11]).toBe(transcript[11].text);
  });

  it('replaces whole words only, never inside another word', () => {
    const line = 'I discovered a Disco bug in the discotheque of Disco.';
    const own = [...transcript.slice(0, 13), { role: 'user' as const, text: line }];
    const reading = settleReading({ turns: [], repairs: [{ line: 13, heard: 'Disco', meant: 'Tisko', why: 'fact' }] }, { setup, drills, transcript: own });
    expect(reading.meant[13]).toBe('I discovered a Tisko bug in the discotheque of Tisko.');
    const inside = settleReading({ turns: [], repairs: [{ line: 13, heard: 'disc', meant: 'Tisko', why: 'fact' }] }, { setup, drills, transcript: own });
    expect(inside.rejected.map((r) => r.reason)).toEqual(['not_in_line']);
  });

  describe('refuses a swap that could change what was said, even when the two sound alike', () => {
    const tech = resolveInterviewSetup(
      {
        key_terms: ['Next.js', 'NestJS', 'Redux', 'Redis', 'React', 'Postgres'],
        learner: { facts: [{ id: 'f', text: 'Built with React and Postgres, then MySQL.', names: ['React', 'Postgres', 'MySQL'] }] },
      },
      { style: 'real-call' },
    );
    const settle = (heard: string, meant: string) => {
      const own = [{ role: 'model' as const, text: 'Tell me about it.' }, { role: 'user' as const, text: `So ${heard} was the part, and it helped.` }];
      return settleReading({ turns: [], repairs: [{ line: 1, heard, meant, why: 'fact' }] }, { setup: tech, drills: [], transcript: own });
    };
    it.each([
      ['Nest', 'Next.js', 'swaps_names'],
      ['Redux', 'Redis', 'swaps_names'],
      ['Redis', 'Redux', 'swaps_names'],
      ['Preact', 'React', 'swaps_names'],
      ['PostgREST', 'Postgres', 'swaps_names'],
      ['MSSQL', 'MySQL', 'swaps_names'],
      ["can't", 'can', 'changes_meaning'],
      ['fifteen', 'fifty', 'changes_meaning'],
      ['I', 'a', 'too_short'],
    ])('%s for %s: %s', (heard, meant, reason) => {
      const reading = settle(heard, meant);
      expect(reading.repairs).toEqual([]);
      expect(reading.rejected.map((r) => r.reason)).toEqual([reason]);
    });
  });

  it('scores only questions: small talk, the framing and the closing stay out', () => {
    const reading = read();
    expect(SCORED_KINDS).toEqual(['question']);
    expect(reading.turns.map((t) => [t.turn, t.kind, t.scored])).toEqual([
      [1, 'small_talk', false],
      [2, 'statement_informs', false],
      [3, 'question', true],
      [4, 'question', true],
      [5, 'question', true],
      [6, 'question', true],
      [7, 'question', true],
      [8, 'closing', false],
    ]);
    const ramp = reading.turns[6];
    expect(ramp.answer_lines).toEqual([13]);
    expect(ramp.words).toBeGreaterThan(100);
    expect(ramp.seconds).toBeNull();
  });

  it('keeps only keys the lesson has, so the judgement sees the questions that were asked and no other', () => {
    const raw = structuredClone(fixture.reading);
    raw.turns[4].key = { id: 'made-up-key', match: 'same_question' };
    const reading = read(raw);
    expect(reading.turns[4].key).toBeNull();
    expect(reading.turns.filter((t) => t.key).map((t) => [t.key!.question.id, t.key!.match])).toEqual([
      ['verification', 'same_question'],
      ['hooks', 'same_topic'],
      ['phi-baa', 'same_topic'],
      ['stack', 'same_question'],
    ]);
  });

  it('reads the answer lines from the transcript when the model gives none, and never gives one line to two turns', () => {
    const raw = structuredClone(fixture.reading);
    raw.turns[3].answer_lines = [];
    raw.turns[4].answer_lines = [7, 9];
    const reading = read(raw);
    expect(reading.turns[3].answer_lines).toEqual([7]);
    expect(reading.turns[4].answer_lines).toEqual([9]);
  });

  it('keeps every interviewer turn, unlabeled, when the reading is unusable, and says why it cannot be settled', () => {
    const reading = read('not json');
    expect(reading.turns).toHaveLength(8);
    expect(reading.turns.every((t) => t.kind === null && !t.scored)).toBe(true);
    expect(reading.meant).toEqual(transcript.map((l) => l.text));
    expect(readingProblem('not json', transcript)).toMatch(/not the JSON/);
    expect(readingProblem(fixture.reading, transcript)).toBeNull();
    const oneMissing = { ...fixture.reading, turns: fixture.reading.turns.slice(1) };
    expect(readingProblem(oneMissing, transcript)).toBeNull();
    const twoMissing = { ...fixture.reading, turns: fixture.reading.turns.slice(2) };
    expect(readingProblem(twoMissing, transcript)).toMatch(/2 interviewer turns unlabeled \(1, 2\)/);
  });

  it('passes the sections of the matched keys whole, and no other', () => {
    const chosen = sectionsForReading(read(), fixture.sections);
    expect(chosen.map((s) => s.concept_id)).toEqual(['hooks', 'phi']);
    const hooks = chosen[0].content;
    expect(hooks.indexOf('PreToolUse')).toBeGreaterThan(2500);
  });
});
