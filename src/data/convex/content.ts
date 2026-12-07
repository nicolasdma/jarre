/**
 * The "content" adapter: each method of the port is one call to a function of
 * convex/content.ts (plan 5.3, front A).
 */

import { api } from '../../../convex/_generated/api';
import type { ContentPort } from '../ports/content';
import type { AdapterContext } from './client';

export function contentAdapter({ user, service }: AdapterContext): ContentPort {
  return {
    lesson: (resource_id) => user.query(api.content.lesson, { resource_id }),
    lessonVersion: (resource_id) => user.query(api.content.lessonVersion, { resource_id }),
    feed: (resource_id) => user.query(api.content.feed, { resource_id }),
    resourcesWithDrills: async (resource_ids) =>
      resource_ids.length === 0 ? [] : user.query(api.content.resourcesWithDrills, { resource_ids }),
    conceptDefinitions: async (concept_ids) =>
      concept_ids.length === 0 ? [] : user.query(api.content.conceptDefinitions, { concept_ids }),
    coreCurriculum: (track) => user.query(api.content.coreCurriculum, { track }),
    coreCurriculumForService: (track) => service.query(api.content.coreCurriculumForService, { track }),
    copilotCatalog: (phases) => user.query(api.content.copilotCatalog, { phases }),
    interviewLesson: (resource_id, include) =>
      user.query(api.content.interview, {
        resource_id,
        drills: include.drills ?? false,
        sections: include.sections ?? false,
      }),
    recallDrill: (resource_id, slug) => user.query(api.content.recallDrill, { resource_id, slug }),
  };
}
