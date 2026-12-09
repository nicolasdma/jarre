#!/usr/bin/env tsx
/**
 * Print one voice session whole, from the database: what was chosen (persona,
 * style, depth, prompt version, the hash of the system instruction), what was
 * said, what the runtime did (the agenda's moves, closings the end gate
 * refused, sockets and reconnects, lines the recognizer lost) and, for an
 * interview mock, how the report read and scored each question.
 *
 *   npx tsx scripts/print-voice-session.ts <sessionId> [--verbose] [--notes] [--instruction] [--json] [--env <file>]
 *
 * Reads only (convex/voice.ts, `sessionTrace`, through the data port), with NEXT_PUBLIC_CONVEX_URL and
 * JARRE_SERVICE_KEY from .env.local, or from --env for another deployment
 * (production: a file with its URL and key). --verbose adds the events of
 * every turn; --notes prints each context note the page sent the model whole
 * (one line of each otherwise); --instruction adds the system instruction; --json prints the raw rows instead of the timeline. The timeline
 * is src/lib/voice/session-trace.ts.
 */

import { config as loadEnv } from 'dotenv';
import { dataForService } from '../src/data';
import { renderSessionTrace } from '../src/lib/voice/session-trace';

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const envAt = argv.indexOf('--env');
  const envFile = envAt >= 0 ? argv[envAt + 1] : undefined;
  const sessionId = argv.find((a, i) => !a.startsWith('--') && i !== envAt + 1);
  if (!sessionId || (envAt >= 0 && !envFile)) {
    console.error('usage: npx tsx scripts/print-voice-session.ts <sessionId> [--verbose] [--notes] [--instruction] [--json] [--env <file>]');
    process.exit(2);
  }
  if (envFile) loadEnv({ path: envFile, override: true });
  else {
    loadEnv({ path: '.env.local' });
    loadEnv();
  }
  const trace = await dataForService().voice.sessionTrace(sessionId);
  if (argv.includes('--json')) console.log(JSON.stringify(trace, null, 2));
  else console.log(renderSessionTrace(trace, { verbose: argv.includes('--verbose'), notes: argv.includes('--notes'), instruction: argv.includes('--instruction') }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
