/**
 * The "progress" adapter: implements the port with convex/progress.ts.
 * Front D (plan 5.3).
 */

import { api } from '../../../convex/_generated/api';
import type { ProgressPort } from '../ports/progress';
import type { AdapterContext } from './client';

export function progressAdapter({ user }: AdapterContext): ProgressPort {
  return {
    learn: (resource_id) => user.query(api.progress.learn, { resource_id }),
    saveLearn: async (progress) => {
      await user.mutation(api.progress.saveLearn, progress);
    },
    submitExercise: (exercise) => user.mutation(api.progress.submitExercise, exercise),
    projects: () => user.query(api.progress.projects, {}),
    projectLevels: (project_id) => user.query(api.progress.projectLevels, { project_id }),
    setProjectStatus: (input) => user.mutation(api.progress.setProjectStatus, input),
  };
}
