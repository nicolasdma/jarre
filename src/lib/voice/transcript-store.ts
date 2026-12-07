/**
 * Jarre - Store transcript rows once each (server)
 *
 * Every utterance carries `client_turn_id` = `${sessionId}-${seq}`. A retried
 * batch must store nothing new: on 2026-11-18 the rows went in without their
 * ids and a retried batch was stored twice. The store skips a turn id the
 * session already has, in one transaction with the session's
 * `last_activity_at` (`data.voice.appendTranscript`).
 */

import type { DataAccess } from '@/data';

export interface TranscriptRow {
  session_id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  client_turn_id: string;
  client_seq: number | null;
}

/** Rows whose turn id is not stored yet, each turn id once (the first wins). */
export function newRowsOnly(rows: TranscriptRow[], storedTurnIds: Iterable<string>): TranscriptRow[] {
  const seen = new Set(storedTurnIds);
  const out: TranscriptRow[] = [];
  for (const row of rows) {
    if (seen.has(row.client_turn_id)) continue;
    seen.add(row.client_turn_id);
    out.push(row);
  }
  return out;
}

/**
 * Stores one session's batch idempotently, as the user the session's write
 * token names. Returns how many rows were new.
 */
export async function storeTranscriptRows(
  data: Pick<DataAccess, 'voice'>,
  sessionId: string,
  userId: string,
  rows: TranscriptRow[],
): Promise<number> {
  const unique = newRowsOnly(
    rows.filter((row) => row.session_id === sessionId),
    [],
  );
  if (unique.length === 0) return 0;
  const { stored } = await data.voice.appendTranscript(
    sessionId,
    userId,
    unique.map(({ role, text, timestamp, client_turn_id, client_seq }) => ({
      role,
      text,
      timestamp,
      client_turn_id,
      client_seq,
    })),
  );
  return stored;
}
