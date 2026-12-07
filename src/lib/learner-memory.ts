/**
 * Jarre - Learner Concept Memory
 *
 * Stores and retrieves misconceptions/strengths detected in evaluations.
 * Used to personalize future tutoring, practice, and evaluation sessions.
 *
 * The browser imports this file too (formatMemoryForPrompt): nothing here may
 * import server code. The data comes in as an argument.
 */

import type { DataAccess } from '@/data';
import type { ConceptMemory } from '@/data/ports/tutorMemory';
import { createLogger } from '@/lib/logger';

const log = createLogger('LearnerMemory');

// ============================================================================
// Types
// ============================================================================

export interface LearnerConceptMemory {
  conceptId: string;
  misconceptions: string[];
  strengths: string[];
  escalationLevel: string;
  analogies: string[];
  openQuestions: string[];
  personalExamples: string[];
  connectionsMade: string[];
}

export interface UpdateMemoryParams {
  misconceptions?: string[];
  strengths?: string[];
  escalationLevel?: string;
  analogies?: string[];
  openQuestions?: string[];
  personalExamples?: string[];
  connectionsMade?: string[];
}

type MemoryData = Pick<DataAccess, 'tutorMemory'>;

// ============================================================================
// Read
// ============================================================================

const list = (value: unknown): string[] => (Array.isArray(value) ? value : []);

/** A stored memory row as the tutor's prompt reads it. */
export function toLearnerConceptMemory(row: ConceptMemory): LearnerConceptMemory {
  return {
    conceptId: row.concept_id,
    misconceptions: list(row.misconceptions),
    strengths: list(row.strengths),
    escalationLevel: row.escalation_level || 'pump',
    analogies: list(row.analogies),
    openQuestions: list(row.open_questions),
    personalExamples: list(row.personal_examples),
    connectionsMade: list(row.connections_made),
  };
}

// ============================================================================
// Write
// ============================================================================

/**
 * Update the signed-in learner's memory of several concepts after a scoring,
 * all of them or none. Misconceptions and strengths ACCUMULATE (deduplicated),
 * not replace. Never throws: a scoring is not lost over its memory.
 */
export async function updateLearnerConceptMemories(
  data: MemoryData,
  updates: ({ conceptId: string } & UpdateMemoryParams)[],
): Promise<void> {
  if (updates.length === 0) return;
  try {
    await data.tutorMemory.merge(
      updates.map((u) => ({
        concept_id: u.conceptId,
        ...(u.misconceptions ? { misconceptions: u.misconceptions } : {}),
        ...(u.strengths ? { strengths: u.strengths } : {}),
        ...(u.escalationLevel ? { escalation_level: u.escalationLevel } : {}),
        ...(u.analogies ? { analogies: u.analogies } : {}),
        ...(u.openQuestions ? { open_questions: u.openQuestions } : {}),
        ...(u.personalExamples ? { personal_examples: u.personalExamples } : {}),
        ...(u.connectionsMade ? { connections_made: u.connectionsMade } : {}),
      })),
    );
    log.info(`Updated memory for ${updates.length} concept(s): ${updates.map((u) => u.conceptId).join(', ')}`);
  } catch (err) {
    log.error('Failed to update learner memory:', err instanceof Error ? err.message : err);
  }
}

/**
 * How /api/resources/exploration-summary (front F) still calls
 * `updateLearnerConceptMemory` until that front converts it: the old client
 * and the user id. It compiles and fails with a clear message, like every
 * other unconverted path (src/auth/unmigrated.ts). Delete at the integration,
 * once every caller passes `data`.
 */
type UnconvertedCaller = { from: unknown };

/** Update the signed-in learner's memory of one concept. Never throws. */
export async function updateLearnerConceptMemory(
  data: MemoryData,
  conceptId: string,
  updates: UpdateMemoryParams,
): Promise<void>;
export async function updateLearnerConceptMemory(
  supabase: UnconvertedCaller,
  userId: string,
  conceptId: string,
  updates: UpdateMemoryParams,
): Promise<void>;
export async function updateLearnerConceptMemory(
  first: MemoryData | UnconvertedCaller,
  second: string,
  third: string | UpdateMemoryParams,
): Promise<void> {
  if (typeof third === 'string' || !('tutorMemory' in first)) {
    throw new Error('Ruta sin migrar: updateLearnerConceptMemory recibe data (src/data), no el cliente de Supabase.');
  }
  await updateLearnerConceptMemories(first, [{ conceptId: second, ...third }]);
}

// ============================================================================
// Format for Prompt Injection
// ============================================================================

/**
 * Convert learner memory into text suitable for system prompt injection.
 * Returns null if no meaningful memory exists.
 */
export function formatMemoryForPrompt(
  memory: LearnerConceptMemory[],
  language: 'en' | 'es' = 'en',
  nameMap?: Record<string, string>,
): string | null {
  const withContent = memory.filter(
    (m) =>
      m.misconceptions.length > 0 ||
      m.strengths.length > 0 ||
      m.analogies.length > 0 ||
      m.openQuestions.length > 0 ||
      m.personalExamples.length > 0 ||
      m.connectionsMade.length > 0,
  );

  if (withContent.length === 0) return null;

  if (language === 'es') {
    let text = 'CONOCIMIENTO PREVIO DEL ESTUDIANTE:\n';

    for (const m of withContent) {
      text += `\nConcepto: ${nameMap?.[m.conceptId] ?? m.conceptId}\n`;
      if (m.misconceptions.length > 0) {
        text += `Misconceptions detectadas previamente:\n`;
        text += m.misconceptions.map((mc) => `- ${mc}`).join('\n') + '\n';
      }
      if (m.strengths.length > 0) {
        text += `Fortalezas demostradas:\n`;
        text += m.strengths.map((s) => `- ${s}`).join('\n') + '\n';
      }
      if (m.analogies.length > 0) {
        text += `Analogías que usa:\n`;
        text += m.analogies.map((a) => `- ${a}`).join('\n') + '\n';
      }
      if (m.openQuestions.length > 0) {
        text += `Preguntas abiertas:\n`;
        text += m.openQuestions.map((q) => `- ${q}`).join('\n') + '\n';
      }
      if (m.personalExamples.length > 0) {
        text += `Ejemplos personales:\n`;
        text += m.personalExamples.map((e) => `- ${e}`).join('\n') + '\n';
      }
      if (m.connectionsMade.length > 0) {
        text += `Conexiones descubiertas:\n`;
        text += m.connectionsMade.map((c) => `- ${c}`).join('\n') + '\n';
      }
    }

    text += '\nUsá esta información para adaptar tu approach. Probá específicamente las misconceptions conocidas para ver si fueron superadas.';
    return text;
  }

  let text = 'PRIOR KNOWLEDGE ABOUT THE STUDENT:\n';

  for (const m of withContent) {
    text += `\nConcept: ${nameMap?.[m.conceptId] ?? m.conceptId}\n`;
    if (m.misconceptions.length > 0) {
      text += `Previously detected misconceptions:\n`;
      text += m.misconceptions.map((mc) => `- ${mc}`).join('\n') + '\n';
    }
    if (m.strengths.length > 0) {
      text += `Demonstrated strengths:\n`;
      text += m.strengths.map((s) => `- ${s}`).join('\n') + '\n';
    }
    if (m.analogies.length > 0) {
      text += `Analogies they use:\n`;
      text += m.analogies.map((a) => `- ${a}`).join('\n') + '\n';
    }
    if (m.openQuestions.length > 0) {
      text += `Open questions:\n`;
      text += m.openQuestions.map((q) => `- ${q}`).join('\n') + '\n';
    }
    if (m.personalExamples.length > 0) {
      text += `Personal examples:\n`;
      text += m.personalExamples.map((e) => `- ${e}`).join('\n') + '\n';
    }
    if (m.connectionsMade.length > 0) {
      text += `Connections they've made:\n`;
      text += m.connectionsMade.map((c) => `- ${c}`).join('\n') + '\n';
    }
  }

  text += '\nUse this information to adapt your approach. Specifically probe known misconceptions to see if they have been overcome.';
  return text;
}

