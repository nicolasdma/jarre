/**
 * The "progress" port (plan 5.3, front D): the user's place in a lesson,
 * exercise answers and projects.
 * Rows are `Row<'table'>` from ../types; nothing here names the backend.
 */

import type { Row } from '../types';

export type SavedLearnProgress = Row<'learn_progress'>;
export type ProjectStatus = Row<'project_progress'>['status'];
type MasteryLevel = Row<'concept_progress'>['level'];

export interface LearnProgressToSave {
  resource_id: string;
  current_step: string;
  active_section: number;
  completed_sections: number[];
  section_state: unknown;
  review_state: unknown;
}

export interface ExerciseToSubmit {
  exercise_id: string;
  exercise_type: string;
  section_id: string | null;
  concept_id: string | null;
  score: number;
  is_correct: boolean;
  details: unknown;
  time_spent_seconds: number | null;
}

export interface ProjectWithProgress {
  project: Row<'projects'>;
  progress: Pick<Row<'project_progress'>, 'status' | 'started_at' | 'completed_at'> | null;
  /** The concepts it maps to, name resolved (the id if the concept is gone). */
  concepts: { id: string; name: string }[];
}

export interface ProjectLevels {
  project: { id: string; title: string };
  concepts: { concept_id: string; level: MasteryLevel }[];
}

export interface ProgressPort {
  /** The user's saved place in a lesson, or null. */
  learn(resource_id: string): Promise<SavedLearnProgress | null>;
  /** Save it, awarding the XP of every section completed for the first time. */
  saveLearn(progress: LearnProgressToSave): Promise<void>;
  /** Record an exercise answer; returns its attempt number. */
  submitExercise(exercise: ExerciseToSubmit): Promise<{ attempt_number: number }>;
  /** Every project with its concepts and the user's progress, by phase. */
  projects(): Promise<ProjectWithProgress[]>;
  /** A project and the user's level of each of its concepts; null if there is no such project. */
  projectLevels(project_id: string): Promise<ProjectLevels | null>;
  /** Set the user's status on a project and apply the level changes; null if there is no such project. */
  setProjectStatus(input: {
    project_id: string;
    status: ProjectStatus;
    advance: { concept_id: string; from: MasteryLevel; to: MasteryLevel }[];
  }): Promise<{ advanced: string[] } | null>;
}
