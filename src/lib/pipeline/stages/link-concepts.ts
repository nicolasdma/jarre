/**
 * Pipeline Stage 6: Link Concepts
 *
 * Extracts concepts from the generated content and links them to the curriculum.
 * Wraps existing extractConcepts() and linkToCurriculum().
 * Creates new concepts for auto-generated courses that don't match curriculum.
 */

import { createLogger } from '@/lib/logger';
import { extractConcepts } from '@/lib/ingest/extract-concepts';
import { linkToCurriculum } from '@/lib/ingest/link-to-curriculum';
import type { DataAccess } from '@/data';
import type { ContentOutput, ConceptOutput } from '../types';

const log = createLogger('Pipeline:Concepts');

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);
}

/**
 * Stage 6: Extract and link concepts.
 */
export async function linkConceptsStage(params: {
  contentOutput: ContentOutput;
  videoTitle: string;
  userId: string;
  language: string;
  data: DataAccess;
}): Promise<{ output: ConceptOutput; tokensUsed: number }> {
  const { contentOutput, videoTitle, userId, language, data } = params;

  // Combine all section content for concept extraction
  const fullContent = contentOutput.sections
    .map((s) => `## ${s.title}\n\n${s.contentMarkdown}`)
    .join('\n\n');

  // Step 1: Extract concepts using existing utility
  const extraction = await extractConcepts({
    title: videoTitle,
    content: fullContent,
    type: 'lecture',
    userId,
    language,
  });

  let totalTokens = extraction.tokensUsed;

  // Step 2: Link to curriculum using existing utility
  const linking = await linkToCurriculum({
    extractedConcepts: extraction.concepts,
    resourceTitle: videoTitle,
    resourceSummary: extraction.summary,
    data,
    userId,
    language,
  });

  totalTokens += linking.tokensUsed;

  // Step 3: Build concept output
  // Linked concepts come from curriculum; new concepts inherit their most frequent phase.
  const linkedConceptIds = new Set(linking.links.map((l) => l.curriculumConceptId));
  const targetPhase = await data.pipeline.targetPhase([...linkedConceptIds], userId);

  const concepts: ConceptOutput['concepts'] = [];
  const resourceConcepts: ConceptOutput['resourceConcepts'] = [];

  // Add curriculum-linked concepts
  for (const link of linking.links) {
    if (!concepts.some((c) => c.id === link.curriculumConceptId)) {
      concepts.push({
        id: link.curriculumConceptId,
        name: link.curriculumConceptName,
        slug: slugify(link.curriculumConceptName),
        isNew: false,
      });
      resourceConcepts.push({
        conceptId: link.curriculumConceptId,
        isPrerequisite: false,
      });
    }
  }

  // For extracted concepts that didn't match curriculum, reuse one from a previous
  // run (same id, or same slug: slugs are unique) or create it.
  const unmatched = extraction.concepts
    .filter((extracted) => extracted.relevance >= 0.6)
    .filter((extracted) => !linking.links.some((l) => l.extractedConceptName === extracted.name))
    .map((extracted) => {
      const slug = slugify(extracted.name);
      return { id: `auto-${slug}`, name: extracted.name, slug, canonical_definition: extracted.description };
    });

  let ensured: Awaited<ReturnType<DataAccess['pipeline']['ensureConcepts']>> = [];
  if (unmatched.length > 0) {
    try {
      ensured = await data.pipeline.ensureConcepts(targetPhase, unmatched, userId);
    } catch (error) {
      log.warn(`Failed to create concepts: ${(error as Error).message}`);
    }
  }

  for (const concept of ensured) {
    if (!concepts.some((c) => c.id === concept.id)) {
      concepts.push(concept);
    }

    if (!resourceConcepts.some((rc) => rc.conceptId === concept.id)) {
      resourceConcepts.push({
        conceptId: concept.id,
        isPrerequisite: false,
      });
    }
  }

  log.info(
    `Linked ${concepts.length} concepts (${concepts.filter((c) => !c.isNew).length} existing, ${concepts.filter((c) => c.isNew).length} new) in phase ${targetPhase} — ${totalTokens} tokens`,
  );

  return {
    output: { concepts, resourceConcepts },
    tokensUsed: totalTokens,
  };
}
