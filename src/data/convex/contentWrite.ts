/**
 * The "contentWrite" adapter: implements the port with convex/contentWrite.ts.
 *
 * A lesson goes in batches: at most BATCH_ROWS rows and BATCH_BYTES of JSON
 * per call, under Convex's per-call limits with room to spare (the biggest
 * real lesson, 3y-health-tecnica-v2, is a 410 kB file). A row bigger than the
 * byte budget goes alone.
 */

import { api } from '../../../convex/_generated/api';
import type { ContentWritePort, EnrolledCard } from '../ports/contentWrite';
import type { AdapterContext } from './client';

/** Mirrors MAX_ROWS_PER_CALL of convex/contentWrite.ts, with margin. */
export const BATCH_ROWS = 100;
export const BATCH_BYTES = 512 * 1024;

/** Split rows into calls of at most `maxRows` rows and about `maxBytes` of JSON. */
export function batches<T>(rows: readonly T[], maxRows = BATCH_ROWS, maxBytes = BATCH_BYTES): T[][] {
  const out: T[][] = [];
  let current: T[] = [];
  let size = 0;
  for (const row of rows) {
    const bytes = JSON.stringify(row)?.length ?? 0;
    if (current.length > 0 && (current.length >= maxRows || size + bytes > maxBytes)) {
      out.push(current);
      current = [];
      size = 0;
    }
    current.push(row);
    size += bytes;
  }
  if (current.length > 0) out.push(current);
  return out;
}

const PAGE = 200;

export function contentWriteAdapter({ service }: AdapterContext): ContentWritePort {
  const sum = async <T>(rows: readonly T[], call: (batch: T[]) => Promise<number>): Promise<number> => {
    let total = 0;
    for (const batch of batches(rows)) total += await call(batch);
    return total;
  };

  return {
    ownerCandidates: (limit) => service.query(api.contentWrite.ownerCandidates, { limit }),

    placement: (resource_id, track, phase) => service.query(api.contentWrite.placement, { resource_id, track, phase }),

    upsertLesson: async (lesson) => {
      const resource_id = lesson.resource.id;
      await sum(lesson.concepts, (concepts) => service.mutation(api.contentWrite.writeConcepts, { resource_id, concepts }));
      await service.mutation(api.contentWrite.writeResource, {
        resource: lesson.resource,
        activate_data: lesson.activate_data ?? null,
        ...(lesson.interview !== undefined ? { interview: lesson.interview } : {}),
        concept_ids: lesson.concepts.map((c) => c.id),
      });
      await sum(lesson.sections, (sections) => service.mutation(api.contentWrite.writeSections, { resource_id, sections }));
      await sum(lesson.quizzes, (quizzes) => service.mutation(api.contentWrite.writeQuizzes, { resource_id, quizzes }));
      await sum(lesson.questions, (questions) => service.mutation(api.contentWrite.writeQuestions, { resource_id, questions }));
      await sum(lesson.cards, (cards) => service.mutation(api.contentWrite.writeCards, { cards }));
      await sum(lesson.drills, (drills) => service.mutation(api.contentWrite.writeDrills, { resource_id, drills }));
    },

    deactivateMissing: (resource_id, kind, scope, keep) =>
      sum(scope, (batch) => service.mutation(api.contentWrite.deactivateMissing, { resource_id, kind, scope: batch, keep })),

    deleteMissing: (resource_id, kind, keep) => service.mutation(api.contentWrite.deleteMissing, { resource_id, kind, keep }),

    enrolledCards: async (user_id) => {
      const ids = new Set<string>();
      const cards: EnrolledCard[] = [];
      let cursor: string | null = null;
      for (;;) {
        const page: { ids: string[]; cards: EnrolledCard[]; isDone: boolean; continueCursor: string } =
          await service.query(api.contentWrite.enrolledCards, { user_id, paginationOpts: { numItems: PAGE, cursor } });
        for (const id of page.ids) ids.add(id);
        cards.push(...page.cards);
        if (page.isDone) break;
        cursor = page.continueCursor;
      }
      return { ids, cards };
    },

    enrollOwner: async (user_id, resource_id, concept_ids, card_ids) => {
      const total = { raised: 0, enrolled: 0 };
      const run = async (concepts: string[], cards: string[]) => {
        const r = await service.mutation(api.contentWrite.enrollOwner, { user_id, resource_id, concept_ids: concepts, card_ids: cards });
        total.raised += r.raised;
        total.enrolled += r.enrolled;
      };
      for (const concepts of batches(concept_ids)) await run(concepts, []);
      for (const cards of batches(card_ids)) await run([], cards);
      return total;
    },

    lesson: (resource_id) => service.query(api.contentWrite.lesson, { resource_id }),

    existingConcepts: async (ids) => {
      const found = new Set<string>();
      for (const batch of batches(ids)) for (const id of await service.query(api.contentWrite.existingConcepts, { ids: batch })) found.add(id);
      return found;
    },

    conceptsWithCards: async (concept_ids) => {
      const found = new Set<string>();
      for (const batch of batches(concept_ids)) {
        for (const id of await service.query(api.contentWrite.conceptsWithCards, { concept_ids: batch })) found.add(id);
      }
      return found;
    },

    insertCards: (cards) => sum(cards, (batch) => service.mutation(api.contentWrite.insertCards, { cards: batch })),
  };
}
