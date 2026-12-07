/**
 * GET /api/voice/freeform/context
 *
 * Returns the full context for a freeform voice session:
 * - All concept progress (with names and phases)
 * - Recent consumption_log entries
 * - All learner memory
 * - Aggregated open questions
 *
 * One read (`data.voice.freeformContext`).
 */

import { withAuth } from '@/lib/api/middleware';
import { jsonOk } from '@/lib/api/errors';
import { toLearnerConceptMemory } from '@/lib/learner-memory';
import { createLogger } from '@/lib/logger';

const log = createLogger('FreeformContext');

export const GET = withAuth(async (_request, { data }) => {
  const context = await data.voice.freeformContext();

  const conceptOf = new Map(context.concepts.map((c) => [c.id, { name: c.name, phase: parseInt(c.phase) || 0 }]));
  const resourceTitle = new Map(context.resources.map((r) => [r.id, r.title]));
  const userResourceOf = new Map(context.user_resources.map((r) => [r.id, r]));

  // Concept progress with names
  const conceptProgress = context.progress.map((p) => ({
    conceptId: p.concept_id,
    conceptName: conceptOf.get(p.concept_id)?.name || p.concept_id,
    level: parseInt(p.level) || 0,
    phase: conceptOf.get(p.concept_id)?.phase || 0,
  }));

  // Recent activity, with the title of what was consumed
  const recentActivity = context.activity.map((e) => {
    const title = e.resource_id
      ? resourceTitle.get(e.resource_id) || 'Unknown'
      : e.user_resource_id
        ? userResourceOf.get(e.user_resource_id)?.title || 'Unknown'
        : 'Activity';
    const type = e.user_resource_id ? userResourceOf.get(e.user_resource_id)?.type || e.event_type : e.event_type;
    const concepts = (e.concepts_touched || []).map((id: string) => conceptOf.get(id)?.name || id).filter(Boolean);

    return {
      title,
      type,
      date: new Date(e.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      concepts,
    };
  });

  const learnerMemory = context.memory.map(toLearnerConceptMemory);

  // Aggregate open questions
  const openQuestions = learnerMemory.flatMap((m) => m.openQuestions).filter((q) => q.length > 0);

  log.info(`Freeform context: ${conceptProgress.length} concepts, ${recentActivity.length} recent, ${learnerMemory.length} memories, ${openQuestions.length} open questions`);

  return jsonOk({
    conceptProgress,
    recentActivity,
    learnerMemory,
    openQuestions,
  });
});
