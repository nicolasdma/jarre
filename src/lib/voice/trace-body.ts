/**
 * The body of POST /api/voice/session/trace, shaped defensively (it comes from
 * the browser): what a voice session ran with and the context notes the page
 * sent the model, as text, kept in voice_session_traces.
 */

import { z } from 'zod';

/** The same limits the store enforces (convex/voice.ts): past them a request is refused or a note cut. */
export const TRACE_BODY_INSTRUCTION_MAX = 200_000;
export const TRACE_BODY_NOTE_MAX = 12_000;
export const TRACE_BODY_NOTES_MAX = 20;

const flatValue = z.union([z.string().max(200), z.number().finite(), z.boolean()]);

const TraceBodySchema = z.object({
  setup: z.record(z.string().max(40), flatValue).optional(),
  instruction: z.string().max(TRACE_BODY_INSTRUCTION_MAX).optional(),
  instructionHash: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  notes: z
    .array(
      z.object({
        at: z.string().datetime({ offset: true }),
        kind: z.string().min(1).max(40),
        text: z.string().min(1),
      }),
    )
    .max(TRACE_BODY_NOTES_MAX)
    .optional(),
});

export interface TraceWrite {
  setup?: Record<string, string | number | boolean>;
  instruction?: string;
  instruction_hash?: string;
  notes?: { at: string; kind: string; text: string }[];
}

/** What to store, or null when the body is not a trace or brings nothing. */
export function parseTraceBody(raw: unknown): TraceWrite | null {
  const parsed = TraceBodySchema.safeParse(raw);
  if (!parsed.success) return null;
  const { setup, instruction, instructionHash, notes } = parsed.data;
  const out: TraceWrite = {
    ...(setup && Object.keys(setup).length ? { setup } : {}),
    ...(instruction ? { instruction } : {}),
    ...(instructionHash ? { instruction_hash: instructionHash } : {}),
    ...(notes?.length ? { notes: notes.map((n) => ({ ...n, text: n.text.slice(0, TRACE_BODY_NOTE_MAX) })) } : {}),
  };
  return Object.keys(out).length ? out : null;
}
