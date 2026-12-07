/**
 * The "insights" port: the proactive suggestions and what the insight engine
 * (src/lib/insights/generate-insights.ts) reads to decide them. Owned by
 * front F (plan 5.3). Every method runs for the signed-in user.
 */

import type { Row } from '../types';

export type InsightSuggestion = Row<'insight_suggestions'>;

export interface InsightSuggestionInput {
  type: string;
  title: string;
  description: string;
  action_type: string;
  action_data: Record<string, unknown>;
  concept_ids: string[];
  priority: number;
  expires_at: string;
}

export interface InsightsPort {
  /** The pending suggestions, highest priority first, then newest (at most 10). */
  pending(): Promise<InsightSuggestion[]>;
  /** Accept or dismiss one. False if it is gone or not the user's. */
  setStatus(id: string, status: 'accepted' | 'dismissed'): Promise<boolean>;
  /** Save suggestions, skipping one whose type and title is already pending. Returns how many were saved. */
  save(suggestions: InsightSuggestionInput[]): Promise<number>;
  /** A user resource's title, type and links, each with the user's level and the concept's name; null if not theirs. */
  resourceLinks(userResourceId: string): Promise<{
    title: string;
    type: string;
    links: {
      concept_id: string;
      relationship: string;
      extracted_concept_name: string;
      level: string | null;
      concept_name: string | null;
    }[];
  } | null>;
  /** Concepts above level 0 last evaluated before `beforeIso`, the tutor's memory per concept, and their names. */
  gaps(beforeIso: string): Promise<{
    stale: { concept_id: string; level: string; last_evaluated_at: string | null }[];
    memory: { concept_id: string; open_questions: unknown; misconceptions: unknown }[];
    names: Record<string, string>;
  }>;
  /** The concepts at level 2 or more; `levels` counts the progress rows that matched. */
  advancedConcepts(): Promise<{ levels: number; concepts: { id: string; name: string; canonical_definition: string }[] }>;
}
