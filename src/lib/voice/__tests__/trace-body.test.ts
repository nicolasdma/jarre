import { describe, expect, it } from 'vitest';
import { parseTraceBody, TRACE_BODY_NOTE_MAX } from '../trace-body';

const at = '2026-12-09T19:22:05.000Z';

describe('trace body', () => {
  it('keeps the setup, the instruction with its hash and the notes', () => {
    expect(
      parseTraceBody({
        sessionId: 's1',
        writeToken: 'x',
        setup: { persona: 'josh', depth: 3, agenda: 'agenda-1' },
        instruction: '# Who you are\nYou play Josh.',
        instructionHash: '0123456789abcdef',
        notes: [{ at, kind: 'agenda', text: "[Interviewer's private note] FOLLOW UP" }],
      }),
    ).toEqual({
      setup: { persona: 'josh', depth: 3, agenda: 'agenda-1' },
      instruction: '# Who you are\nYou play Josh.',
      instruction_hash: '0123456789abcdef',
      notes: [{ at, kind: 'agenda', text: "[Interviewer's private note] FOLLOW UP" }],
    });
  });

  it('cuts a note that is too long and refuses what is not a trace', () => {
    const long = parseTraceBody({ notes: [{ at, kind: 'editor', text: 'x'.repeat(TRACE_BODY_NOTE_MAX + 50) }] });
    expect(long?.notes?.[0].text).toHaveLength(TRACE_BODY_NOTE_MAX);
    expect(parseTraceBody({})).toBeNull();
    expect(parseTraceBody({ setup: {} })).toBeNull();
    expect(parseTraceBody({ notes: [{ at: 'yesterday', kind: 'agenda', text: 'x' }] })).toBeNull();
    expect(parseTraceBody({ instructionHash: 'not-a-hash', instruction: 'x' })).toBeNull();
    expect(parseTraceBody({ setup: { nested: { a: 1 } } })).toBeNull();
    expect(parseTraceBody(null)).toBeNull();
  });
});
