/**
 * POST /api/resources/ingest
 *
 * Ingests an external resource: creates the record, resolves content,
 * extracts concepts via DeepSeek, links to curriculum, and saves edges.
 *
 * Body: { title: string, url?: string, type: string, userNotes?: string }
 * Response: IngestResult
 */

import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { badRequest, jsonOk } from '@/lib/api/errors';
import { resolveContent } from '@/lib/ingest/content-resolver';
import { extractConcepts } from '@/lib/ingest/extract-concepts';
import { linkToCurriculum } from '@/lib/ingest/link-to-curriculum';
import { createLogger } from '@/lib/logger';
import { generateMasteryCatalystInsights, saveInsightSuggestions } from '@/lib/insights/generate-insights';
import { checkTokenBudget } from '@/lib/api/rate-limit';
import type { IngestResult } from '@/lib/ingest/types';

const log = createLogger('Ingest');

const VALID_TYPES = ['youtube', 'article', 'paper', 'book', 'podcast', 'other'];

export const POST = withAuth(async (request, { data, supabase, user, byokKeys }) => {
  const body = await request.json().catch(() => null);

  if (!body?.title || typeof body.title !== 'string') {
    throw badRequest('title is required');
  }

  const title = body.title.trim();
  const url = body.url?.trim() || null;
  const type = VALID_TYPES.includes(body.type) ? body.type : 'other';
  const userNotes = body.userNotes?.trim() || null;

  if (!url && !userNotes) {
    throw badRequest('Either url or userNotes is required');
  }

  // Language and phase of the user (Spanish and phase 1 when the profile is missing)
  const profile = await data.account.profile().catch(() => null);
  const language = profile?.language || 'es';
  const currentPhase = profile?.current_phase || '1';

  const budget = await checkTokenBudget(supabase, user.id, !!byokKeys.deepseek);
  if (!budget.allowed) {
    return NextResponse.json(
      { error: budget.message, reason: budget.reason, used: budget.used, limit: budget.limit },
      { status: 429 },
    );
  }

  // 1. Create resource record with status 'processing'
  let resourceId: string;
  try {
    resourceId = await data.userResources.startIngest({ title, url, type, user_notes: userNotes });
  } catch (error) {
    log.error('Failed to create resource:', (error as Error).message);
    throw new Error('Failed to create resource');
  }

  log.info(`Created resource ${resourceId}: "${title}" (${type})`);

  try {
    // 2. Resolve content
    const resolved = await resolveContent({ url, type, userNotes });

    if (!resolved.rawContent) {
      // Update status to failed
      await data.userResources.failIngest(resourceId);

      throw badRequest('Could not resolve any content. Provide notes or a valid YouTube URL.');
    }

    // Save raw content
    await data.userResources.saveRawContent(resourceId, resolved.rawContent);

    // 3. Extract concepts
    const extraction = await extractConcepts({
      title,
      content: resolved.rawContent,
      type,
      userId: user.id,
      language,
      apiKey: byokKeys.deepseek,
    });

    // 4. Link to curriculum
    const linking = await linkToCurriculum({
      extractedConcepts: extraction.concepts,
      resourceTitle: title,
      resourceSummary: extraction.summary,
      data,
      userId: user.id,
      language,
      userPhase: currentPhase,
      apiKey: byokKeys.deepseek,
    });

    // 5-7. Save results, concept links (edges) and the consumption log, in one write
    await data.userResources.finishIngest(resourceId, {
      summary: extraction.summary,
      extracted_concepts: extraction.concepts,
      coverage_score: linking.coverageScore,
      links: linking.links.map((link) => ({
        concept_id: link.curriculumConceptId,
        relationship: link.relationship,
        relevance_score: link.relevanceScore,
        extracted_concept_name: link.extractedConceptName,
        explanation: link.explanation,
      })),
      log_metadata: {
        title,
        type,
        linksCount: linking.links.length,
        coverageScore: linking.coverageScore,
      },
    });

    const result: IngestResult = {
      resourceId,
      summary: extraction.summary,
      extractedConcepts: extraction.concepts,
      links: linking.links,
      coverageScore: linking.coverageScore,
      totalTokensUsed: extraction.tokensUsed + linking.tokensUsed,
    };

    log.info(`Ingestion complete for "${title}": ${linking.links.length} links, coverage ${linking.coverageScore}`);

    // 8. Generate mastery catalyst insights (fire-and-forget)
    generateMasteryCatalystInsights(data, resourceId)
      .then((insights) => saveInsightSuggestions(data, insights))
      .catch((err) => log.error('Insight generation failed:', err));

    return jsonOk(result);
  } catch (err) {
    // Update status to failed if pipeline errors out
    try {
      await data.userResources.failIngest(resourceId);
    } catch {
      // Ignore failure to update status
    }

    throw err;
  }
});
