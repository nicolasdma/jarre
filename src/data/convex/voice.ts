/**
 * The "voice" adapter: implements the port by calling the functions of
 * convex/voice.ts. Owned by front E (plan 5.3).
 */

import { api } from '../../../convex/_generated/api';
import type { VoicePort } from '../ports/voice';
import type { AdapterContext } from './client';

const TRANSCRIPT_PAGE = 200;

export function voiceAdapter({ user, service }: AdapterContext): VoicePort {
  return {
    start: (session) => user.mutation(api.voice.start, session),
    session: (session_id) => user.query(api.voice.session, { session_id }),
    transcript: (session_id, page) =>
      user.query(api.voice.transcript, {
        session_id,
        cursor: page?.cursor ?? null,
        limit: page?.limit ?? TRANSCRIPT_PAGE,
      }),
    sectionContext: (input) => user.query(api.voice.sectionContext, input),
    explorationContext: (input) => user.query(api.voice.explorationContext, input),
    freeformContext: () => user.query(api.voice.freeformContext, {}),
    practiceResult: (resource_id) => user.query(api.voice.practiceResult, { resource_id }),
    setPracticeResult: async (session_id, practice_result) => {
      await user.mutation(api.voice.setPracticeResult, { session_id, practice_result });
    },
    saveInterviewReport: async (report) => {
      await user.mutation(api.voice.saveInterviewReport, report);
    },
    scoringInput: (session_id, options) =>
      user.query(api.voice.scoringInput, {
        session_id,
        ...(options?.concept_id === undefined ? {} : { concept_id: options.concept_id }),
      }),
    saveTeachResult: (result) => user.mutation(api.voice.saveTeachResult, result),

    appendTranscript: (session_id, user_id, rows) =>
      service.mutation(api.voice.appendTranscript, { session_id, user_id, rows }),
    end: ({ session_id, user_id, ended_at, diag }) =>
      service.mutation(api.voice.finalize, {
        session_id,
        user_id,
        ...(ended_at === undefined ? {} : { ended_at }),
        ...(diag === undefined || diag === null ? {} : { diag }),
      }),
    claimDigest: (session_id, user_id) => service.mutation(api.voice.claimDigest, { session_id, user_id }),
    digestInput: (session_id, user_id) => service.query(api.voice.digestInput, { session_id, user_id }),
    saveDigest: async (session_id, user_id, summary) => {
      await service.mutation(api.voice.saveSummary, { session_id, user_id, summary });
    },
    settleDigest: async (session_id, user_id, status) => {
      await service.mutation(api.voice.settleDigest, { session_id, user_id, status });
    },
    sessionTrace: (session_id) => service.query(api.voice.sessionTrace, { session_id }),
    saveTrace: (input) => service.mutation(api.voice.saveTrace, input),
    recover: (user_id, now) =>
      service.mutation(api.voice.recover, { user_id, ...(now === undefined ? {} : { now }) }),
  };
}
