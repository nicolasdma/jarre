/**
 * The "userResources" port: the external resources a user adds, their links
 * to the curriculum, and what a voice exploration of one leaves behind.
 * Owned by front F (plan 5.3). Rows are `Row<'table'>` from ../types; nothing
 * here names the backend.
 */

import type { Row } from '../types';

export type UserResource = Row<'user_resources'>;
export type UserResourceLink = Row<'user_resource_concepts'>;

/** A concept link with the concept it points at (null if the concept is gone) and the user's level ('0'..'4', null without progress). */
export interface LinkedConcept {
  link: UserResourceLink;
  concept: { id: string; name: string; canonical_definition: string } | null;
  level: string | null;
}

export interface UserResourceDetail {
  resource: UserResource;
  /** The resolved text, only when asked for (`withBody`); null otherwise. */
  raw_content: string | null;
  links: LinkedConcept[];
}

/** A link to write. A link to a concept that does not exist is skipped. */
export interface ConceptLinkInput {
  concept_id: string;
  relationship: string;
  relevance_score: number | null;
  extracted_concept_name: string;
  explanation: string | null;
}

export interface ExplorationContext {
  transcripts: { role: string; text: string; timestamp: string }[];
  /** Null if the resource is not the user's. */
  resource: { title: string; type: string; summary: string | null } | null;
  links: { extracted_concept_name: string; concept_id: string }[];
  /** The whole curriculum, by name. */
  concepts: { id: string; name: string; canonical_definition: string }[];
}

export interface UserResourcesPort {
  /** One of the user's resources with its links; null if it is not theirs. */
  detail(id: string, options?: { withBody?: boolean }): Promise<UserResourceDetail | null>;
  /** Create the row of a resource being ingested (status 'processing'). Returns its id. */
  startIngest(input: { title: string; url: string | null; type: string; user_notes: string | null }): Promise<string>;
  saveRawContent(id: string, rawContent: string): Promise<void>;
  /** Mark an ingestion failed; a resource that is gone is left alone. */
  failIngest(id: string): Promise<void>;
  /** Summary, extracted concepts, links (source 'ingestion') and the 'added' log entry, in one write. */
  finishIngest(
    id: string,
    result: {
      summary: string;
      extracted_concepts: unknown;
      coverage_score: number;
      links: ConceptLinkInput[];
      log_metadata: Record<string, unknown>;
    },
  ): Promise<void>;
  /** Delete a resource with its links and body; false if it is gone or not the user's. Fails `invalid` if a voice session refers to it. */
  remove(id: string): Promise<boolean>;
  /** What the summary of a voice exploration reads; null if the session is not the user's. */
  explorationContext(sessionId: string, userResourceId: string): Promise<ExplorationContext | null>;
  /** New links (source 'voice_discovery'), the 'discussed' log entry and the session's cached summary. */
  saveExploration(input: {
    sessionId: string;
    userResourceId: string;
    summary: string;
    connections: ConceptLinkInput[];
    log_metadata: Record<string, unknown>;
  }): Promise<void>;
  /** Server: mirror a generated course in a user's resources ("Mi Sistema"). */
  syncFromCourse(userId: string, resourceId: string): Promise<{ userResourceId: string | null; linksCount: number }>;
}
