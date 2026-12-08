/**
 * GET /api/voice/session/context?sectionId=xxx[&resourceId=lesson][&conceptIds=id1,id2,...]
 * GET /api/voice/session/context?userResourceId=xxx[&conceptIds=id1,id2,...]
 *
 * Returns cached conversation summary + learner concept memory
 * for the voice tutor. Memory provides misconceptions/strengths
 * to personalize the session.
 *
 * For exploration sessions: returns user resource data + concept links instead.
 *
 * Response: { summary?: string, learnerMemory?: LearnerConceptMemory[], practicesEnglish?: true,
 *   lessonMemory?: { evidence, preferences } (with resourceId: the learner's evidence for the lesson) }
 * (`practicesEnglish`: the section's lesson has English drills, so the
 * learning tutor works each idea in Spanish and then in English.)
 *        or { resource, links, learnerMemory? }
 *
 * Each shape is one read (`data.voice.sectionContext`, `explorationContext`).
 */

import { after } from 'next/server';
import { dataForService } from '@/data';
import type { Evidence } from '@/data/ports/tutorMemory';
import { withAuth } from '@/lib/api/middleware';
import { recoverUserSessions, runSessionDigest } from '@/lib/voice/session-digest';
import '@/lib/voice/digest-steps';
import type { EvidenceRow } from '@/lib/tutor/evidence';
import { badRequest, jsonOk } from '@/lib/api/errors';
import { toLearnerConceptMemory } from '@/lib/learner-memory';
import { createLogger } from '@/lib/logger';

const log = createLogger('VoiceContext');

/** Recovery digests run after the response, inside this function's lifetime. */
export const maxDuration = 60;

const idsOf = (param: string | null): string[] => (param ? param.split(',').filter(Boolean) : []);

/**
 * The learner's evidence as the browser builds the tutor's brief from it
 * (src/lib/tutor/learner-brief.ts).
 */
const toEvidence = (r: Evidence): EvidenceRow => ({
  sessionId: r.session_id,
  sectionId: r.section_id,
  conceptId: r.concept_id,
  kind: r.kind as EvidenceRow['kind'],
  verdict: r.verdict as EvidenceRow['verdict'],
  resolved: r.resolved,
  statement: r.statement,
  quote: r.quote,
  at: r.at,
});

export const GET = withAuth(async (request, { data, user }) => {
  const url = new URL(request.url);
  const sectionId = url.searchParams.get('sectionId');
  const conceptIds = idsOf(url.searchParams.get('conceptIds'));

  const userResourceId = url.searchParams.get('userResourceId');

  if (sectionId === null && !userResourceId) {
    throw badRequest('sectionId or userResourceId query param is required');
  }

  // For exploration sessions: the user's resource, its concept links with each
  // concept's name, definition and the learner's level, and the memory.
  if (userResourceId) {
    const context = await data.voice.explorationContext({ user_resource_id: userResourceId, concept_ids: conceptIds });
    const conceptOf = new Map(context.concepts.map((c) => [c.id, c]));
    const learnerMemory = context.memory.map(toLearnerConceptMemory);

    return jsonOk({
      resource: context.resource,
      links: context.links.map((l) => ({
        ...l,
        conceptName: conceptOf.get(l.concept_id)?.name || 'Unknown',
        conceptDefinition: conceptOf.get(l.concept_id)?.definition || '',
        masteryLevel: parseInt(conceptOf.get(l.concept_id)?.level ?? '0') || 0,
      })),
      ...(learnerMemory.length > 0 ? { learnerMemory } : {}),
    });
  }

  // Sessions the client never ended, and digests that did not finish, are
  // closed and re-run after this response (src/lib/voice/session-digest.ts),
  // as the server for this request's user.
  after(async () => {
    const service = dataForService();
    for (const sessionId of await recoverUserSessions(service, user.id)) {
      await runSessionDigest(service, sessionId, user.id);
    }
  });

  // The memory is per lesson, not per section: with `resourceId`, the last
  // summary of any section of the lesson, and the learner's evidence.
  const context = await data.voice.sectionContext({
    section_id: sectionId ?? '',
    resource_id: url.searchParams.get('resourceId') || null,
    concept_ids: conceptIds,
  });

  const summary = context.summary || null;
  const learnerMemory = context.memory.map(toLearnerConceptMemory);

  if (summary) {
    log.info(`Cached summary found for section ${sectionId} (${summary.length} chars)`);
  } else {
    log.info(`No cached summary for section ${sectionId}`);
  }

  if (learnerMemory.length > 0) {
    log.info(`Learner memory found for ${learnerMemory.length} concepts`);
  }

  return jsonOk({
    ...(summary ? { summary } : {}),
    ...(learnerMemory.length > 0 ? { learnerMemory } : {}),
    ...(context.practices_english ? { practicesEnglish: true } : {}),
    ...(context.lesson_memory
      ? {
          lessonMemory: {
            evidence: context.lesson_memory.evidence.map(toEvidence),
            preferences: context.lesson_memory.preferences.map(toEvidence),
          },
        }
      : {}),
  });
});
