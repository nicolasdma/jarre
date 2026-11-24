import { describe, expect, it } from 'vitest';
import { resolveInterviewSetup } from '../personas';
import {
  TURN_KINDS,
  TURN_NOTES_FORMAT,
  buildTurnNotesExport,
  buildTurnNotesMessages,
  interviewerTurns,
  parseTurnNotes,
  turnNotesFileName,
  type TimedTranscriptLine,
} from '../turn-notes';

const transcript: TimedTranscriptLine[] = [
  { role: 'user', text: 'Hi!', startedAt: '2026-11-23T15:00:00.120Z', endedAt: '2026-11-23T15:00:00.400Z' },
  { role: 'model', text: 'Hi, how is your Monday going?', startedAt: '2026-11-23T15:00:01.250Z', endedAt: '2026-11-23T15:00:03.004Z' },
  { role: 'user', text: 'Good, thanks, a bit cold here.', startedAt: '2026-11-23T15:00:04.000Z', endedAt: '2026-11-23T15:00:06.000Z' },
  { role: 'model', text: 'We work with a B2B contract, paid monthly in dollars. You are fine with that, right?', startedAt: '2026-11-23T15:00:07.000Z', endedAt: '2026-11-23T15:00:12.500Z' },
  { role: 'model', text: '   ', startedAt: '2026-11-23T15:00:13.000Z' },
  { role: 'user', text: 'Yes, that works for me.' },
  { role: 'model', text: 'Great. Tell me about the last game you shipped.', startedAt: '2026-11-23T15:00:16.000Z', endedAt: '2026-11-23T15:00:18.000Z' },
];

const setup = resolveInterviewSetup({ context: 'A first call for a game studio role.' }, { style: 'real-call' });

describe('interview turn notes', () => {
  it('numbers only the interviewer lines that have words, keeping their place in the transcript', () => {
    expect(interviewerTurns(transcript).map((t) => [t.turn, t.line])).toEqual([[1, 1], [2, 3], [3, 6]]);
  });

  it('asks for one label per marked interviewer turn, with every kind defined', () => {
    const { system, user } = buildTurnNotesMessages({ setup, transcript });
    for (const kind of TURN_KINDS) expect(system).toContain(`"${kind}"`);
    expect(user).toContain('[T1] ALEX: Hi, how is your Monday going?');
    expect(user).toContain('[T2] ALEX: We work with a B2B contract');
    expect(user).toContain('[T3] ALEX: Great. Tell me about the last game you shipped.');
    expect(user).toContain('CANDIDATE: Yes, that works for me.');
    expect(user).toContain('THE JOB: A first call for a game studio role.');
    expect(user).not.toContain('[T4]');
  });

  it('takes the labels by turn number and the text and times from the transcript, never from the model', () => {
    const notes = parseTurnNotes(
      {
        notes: [
          { turn: 1, kind: 'small_talk', topic: 'how the day goes', asks_for: '' },
          { turn: 2, kind: 'statement_expects_confirmation', topic: 'B2B contract', asks_for: 'confirm the B2B contract', text: 'invented by the model' },
          { turn: 2, kind: 'question', topic: 'a second label for the same turn' },
          { turn: 3, kind: 'made_up_kind', topic: 'last game shipped', asks_for: 'describe the last game' },
          { turn: 9, kind: 'question', topic: 'no such turn' },
        ],
      },
      transcript,
    );
    expect(notes).toHaveLength(3);
    expect(notes[0]).toEqual({
      turn: 1,
      line: 1,
      started_at: '2026-11-23T15:00:01.250Z',
      ended_at: '2026-11-23T15:00:03.004Z',
      text: 'Hi, how is your Monday going?',
      kind: 'small_talk',
      topic: 'how the day goes',
      asks_for: '',
    });
    expect(notes[1].kind).toBe('statement_expects_confirmation');
    expect(notes[1].text).toBe(transcript[3].text);
    expect(notes[1].asks_for).toBe('confirm the B2B contract');
    expect(notes[2].kind).toBeNull();
    expect(notes[2].topic).toBe('last game shipped');
  });

  it('keeps every turn, unlabeled, when the model answer is unusable', () => {
    const notes = parseTurnNotes('not json at all', transcript);
    expect(notes.map((n) => n.kind)).toEqual([null, null, null]);
    expect(notes.map((n) => n.text)).toEqual(interviewerTurns(transcript).map((t) => t.entry.text));
  });

  it('exports the notes and the timed transcript as one JSON file, also when the labels failed', () => {
    const now = new Date('2026-11-23T15:30:00.000Z');
    const notes = parseTurnNotes({ notes: [{ turn: 1, kind: 'small_talk', topic: 'day' }] }, transcript);
    const file = buildTurnNotesExport({ setup, lesson: { id: 'mockjob-x', title: 'X' }, sessionId: 'sid-1', transcript, notes, now });
    expect(file.format).toBe(TURN_NOTES_FORMAT);
    expect(file.version).toBe(1);
    expect(file.exported_at).toBe('2026-11-23T15:30:00.000Z');
    expect(file.labeled_by).toBe('after-call-transcript');
    expect(file.labels_error).toBeNull();
    expect(file.style).toBe('real-call');
    expect(file.interviewer).toEqual({ id: 'recruiter', name: 'Alex', role: setup.persona.role });
    expect(file.notes).toBe(notes);
    expect(file.transcript).toHaveLength(transcript.length);
    expect(file.transcript[3]).toEqual({
      line: 3,
      role: 'interviewer',
      started_at: '2026-11-23T15:00:07.000Z',
      ended_at: '2026-11-23T15:00:12.500Z',
      text: transcript[3].text,
    });
    expect(file.transcript[5]).toMatchObject({ role: 'candidate', started_at: null, ended_at: null });
    expect(JSON.parse(JSON.stringify(file))).toEqual(file);

    const failed = buildTurnNotesExport({ setup, lesson: { id: 'mockjob-x', title: 'X' }, sessionId: null, transcript, notes: null, labelsError: 'budget', now });
    expect(failed.labels_error).toBe('budget');
    expect(failed.notes.map((n) => n.kind)).toEqual([null, null, null]);
    expect(failed.notes[1].started_at).toBe('2026-11-23T15:00:07.000Z');
  });

  it('names the file after the lesson, the interviewer and the first time of the call', () => {
    expect(turnNotesFileName('mockjob-x', 'recruiter', transcript)).toBe('turn-notes_mockjob-x_recruiter_2026-11-23T15-00-00-120.json');
  });
});
