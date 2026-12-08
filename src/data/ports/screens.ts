/**
 * The "screens" port: one read per composite screen (plan 3.1.4). Each method
 * hands the page the joined data it used to assemble from parallel queries;
 * what the page computes from it (unlock rules, phases, stats) stays there.
 */

import type { Row } from '../types';

type Resource = Row<'resources'>;
type UserResource = Row<'user_resources'>;
type Concept = Row<'concepts'>;

export interface LibraryResource
  extends Pick<
    Resource,
    'id' | 'title' | 'type' | 'phase' | 'author' | 'description' | 'url' | 'estimated_hours' | 'sort_order'
  > {
  resource_concepts: Pick<Row<'resource_concepts'>, 'concept_id' | 'is_prerequisite'>[];
  hasSections: boolean;
  hasDrills: boolean;
  /** Where the signed-in user left this lesson, or null. */
  progress: Pick<Row<'learn_progress'>, 'active_section' | 'completed_sections'> | null;
}

export interface LibraryProject extends Pick<Row<'projects'>, 'id' | 'title' | 'phase' | 'description' | 'deliverables'> {
  /** The user's status, or null when never started. */
  status: Row<'project_progress'>['status'] | null;
  concepts: { id: string; name: string }[];
}

export type LibraryUserResource = Pick<
  UserResource,
  'id' | 'title' | 'type' | 'status' | 'summary' | 'coverage_score' | 'created_at' | 'url'
>;

export interface LibraryScreen {
  /** Base, unarchived core resources of the track with at least one concept, in phase and sort order. */
  resources: LibraryResource[];
  /** The user's level on the prerequisites of those resources that belong to the track. */
  conceptLevels: Record<string, Row<'concept_progress'>['level']>;
  /** Completed evaluations, newest first. */
  evaluations: Pick<Row<'evaluations'>, 'resource_id' | 'overall_score' | 'completed_at'>[];
  projects: LibraryProject[];
  /** Completed or processing user resources, newest first. */
  userResources: LibraryUserResource[];
  userResourceLinks: {
    concept_id: string;
    user_resource_id: string;
    concept: Pick<Concept, 'phase' | 'track'> | null;
  }[];
  /** Tokens and voice seconds of the month asked for, or null when not asked. */
  usage: { tokens: number; voice_seconds: number } | null;
}

export interface MiSistemaScreen {
  /** Every concept, in phase order. */
  concepts: Pick<Concept, 'id' | 'name' | 'phase' | 'canonical_definition'>[];
  prerequisites: Pick<Row<'concept_prerequisites'>, 'concept_id' | 'prerequisite_id'>[];
  progress: Pick<Row<'concept_progress'>, 'concept_id' | 'level'>[];
  /** The user's completed resources. */
  resources: Pick<UserResource, 'id' | 'title' | 'type' | 'url'>[];
  /** The ingestion's concept links of the user's resources. */
  resourceLinks: Pick<
    Row<'user_resource_concepts'>,
    'user_resource_id' | 'concept_id' | 'relevance_score' | 'relationship'
  >[];
}

export interface ScreensPort {
  /** The library of one track; with `usageMonth` (YYYY-MM, UTC) also that month's usage. */
  library(track: string, usageMonth: string | null): Promise<LibraryScreen>;
  miSistema(): Promise<MiSistemaScreen>;
}
