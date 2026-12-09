'use client';

/**
 * The closing of an interview mock, fetched once per call (POST
 * /api/interview/report): the written report and the labels of every
 * interviewer turn, both from the same reading of the call. `retry` asks again.
 * A result belongs to the call (session) and attempt that asked for it, so a
 * new call never shows the last one's report.
 */

import { useEffect, useState } from 'react';
import type { InterviewReport } from '@/lib/interview/report';
import type { TimedTranscriptLine } from '@/lib/interview/call-reading';
import type { TurnNote } from '@/lib/interview/turn-notes';

export interface InterviewClosing {
  report: InterviewReport | null;
  notes: TurnNote[] | null;
  error: string | null;
  retry: () => void;
}

interface Result {
  key: string;
  report: InterviewReport | null;
  notes: TurnNote[] | null;
  error: string | null;
}

export function useInterviewClosing(params: {
  /** False until the call is over and has answers: nothing is fetched before. */
  enabled: boolean;
  resourceId: string;
  sessionId: string | null;
  personaId: string;
  depth: number;
  style: string;
  transcript: readonly TimedTranscriptLine[];
}): InterviewClosing {
  const { enabled, resourceId, sessionId, personaId, depth, style, transcript } = params;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const key = `${sessionId}:${attempt}`;

  useEffect(() => {
    if (!enabled || !sessionId) return;
    let cancelled = false;
    fetch('/api/interview/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        resourceId,
        sessionId,
        personaId,
        depth,
        style,
        transcript: transcript.map(({ role, text, startedAt, endedAt }) => ({ role, text, startedAt, endedAt })),
      }),
    })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'No se pudo armar el cierre');
        if (!cancelled) setResult({ key, report: data.report as InterviewReport, notes: data.notes as TurnNote[], error: null });
      })
      .catch((e: Error) => {
        if (!cancelled) setResult({ key, report: null, notes: null, error: e.message });
      });
    return () => {
      cancelled = true;
    };
    // The transcript is final once the call is done; it runs again only for a new call or a retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key]);

  const current = result?.key === key ? result : null;
  return {
    report: current?.report ?? null,
    notes: current?.notes ?? null,
    error: enabled && !sessionId ? 'La sesión no quedó guardada: no se puede armar el cierre' : (current?.error ?? null),
    retry: () => setAttempt((n) => n + 1),
  };
}
