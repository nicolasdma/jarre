/**
 * POST /api/resources/exploration-summary
 *
 * Analyzes a voice exploration session transcript and generates:
 * - Session summary
 * - Discovered connections (new links to curriculum)
 * - Open questions
 * - Per-concept learner memory updates
 *
 * Body: { sessionId: string, userResourceId: string }
 */

import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { badRequest, jsonOk } from '@/lib/api/errors';
import { callDeepSeek, parseJsonResponse } from '@/lib/llm/deepseek';
import { ExplorationSummaryResponseSchema } from '@/lib/llm/schemas';
import { updateLearnerConceptMemory } from '@/lib/learner-memory';
import { logTokenUsage } from '@/lib/db/token-usage';
import { createLogger } from '@/lib/logger';
import { TOKEN_BUDGETS } from '@/lib/constants';
import { checkTokenBudget } from '@/lib/api/rate-limit';

const log = createLogger('ExplorationSummary');

export const POST = withAuth(async (request, { data, supabase, user, byokKeys }) => {
  const body = await request.json().catch(() => null);
  const sessionId = body?.sessionId;
  const userResourceId = body?.userResourceId;

  if (!sessionId || typeof sessionId !== 'string') {
    throw badRequest('sessionId is required');
  }
  if (!userResourceId || typeof userResourceId !== 'string') {
    throw badRequest('userResourceId is required');
  }

  const budget = await checkTokenBudget(supabase, user.id, !!byokKeys.deepseek);
  if (!budget.allowed) {
    return NextResponse.json(
      { error: budget.message, reason: budget.reason, used: budget.used, limit: budget.limit },
      { status: 429 },
    );
  }

  // The session must be this user's; with it, its transcript, the resource
  // (none if it is not the user's), its links and the curriculum, in one read.
  const context = await data.userResources.explorationContext(sessionId, userResourceId);
  if (!context) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  const { transcripts, resource, links: existingLinks, concepts: allConcepts } = context;
  if (transcripts.length === 0) {
    log.info(`No transcripts for session ${sessionId}`);
    return jsonOk({ summary: null });
  }

  const conceptList = allConcepts
    .map((c) => `${c.id} | ${c.name} | ${c.canonical_definition || ''}`)
    .join('\n');

  // Build transcript text
  const transcriptText = transcripts
    .map((t) => `${t.role === 'user' ? 'Student' : 'Tutor'}: ${t.text}`)
    .join('\n');

  // Call DeepSeek for analysis
  const { content: responseText, tokensUsed } = await callDeepSeek({
    apiKey: byokKeys.deepseek,
    messages: [
      {
        role: 'system',
        content: `You analyze voice exploration session transcripts between a student and a tutor discussing an external resource.

Resource: "${resource?.title || 'Unknown'}" (${resource?.type || 'unknown'})
Resource summary: ${resource?.summary || 'N/A'}

Your task:
1. Write a concise summary of what was discussed (3-5 sentences).
2. Identify NEW connections discovered during the conversation that weren't in the original resource analysis. For each, specify which curriculum concept it connects to using the curriculum list below.
3. List open questions that emerged but weren't fully answered.
4. For each curriculum concept discussed, extract any misconceptions, strengths, analogies, personal examples, or connections the student made.

Curriculum concepts (id | name | definition):
${conceptList}

Return valid JSON matching the schema.`,
      },
      {
        role: 'user',
        content: `Transcript:\n${transcriptText}`,
      },
    ],
    temperature: 0.2,
    maxTokens: TOKEN_BUDGETS.EXPLORATION_SUMMARY,
    responseFormat: 'json',
    timeoutMs: 60000,
  });

  const parsed = parseJsonResponse(responseText, ExplorationSummaryResponseSchema);

  // Log token usage
  logTokenUsage({ userId: user.id, category: 'exploration_summary', tokens: tokensUsed }).catch(() => {});

  const conceptNameToId = allConcepts.reduce((acc, c) => {
    acc[c.name.toLowerCase()] = c.id;
    return acc;
  }, {} as Record<string, string>);

  // Discovered connections as new edges (the ones already linked are skipped),
  // the consumption log and the session's cached summary, in one write
  const connections = [];
  for (const conn of parsed.discoveredConnections) {
    const conceptId = conceptNameToId[conn.curriculumConceptName.toLowerCase()];
    if (!conceptId) continue;

    const exists = existingLinks.some(
      (l) => l.concept_id === conceptId && l.extracted_concept_name === conn.extractedConceptName
    );
    if (exists) continue;

    connections.push({
      concept_id: conceptId,
      relationship: conn.relationship,
      relevance_score: 0.7,
      extracted_concept_name: conn.extractedConceptName,
      explanation: conn.explanation,
    });
  }

  await data.userResources.saveExploration({
    sessionId,
    userResourceId,
    summary: parsed.summary,
    connections,
    log_metadata: {
      sessionId,
      discoveredConnections: parsed.discoveredConnections.length,
      openQuestions: parsed.openQuestions.length,
    },
  });

  // Update learner memory per concept
  if (parsed.perConcept && parsed.perConcept.length > 0) {
    for (const pc of parsed.perConcept) {
      const conceptId = conceptNameToId[pc.conceptName.toLowerCase()];
      if (!conceptId) continue;

      await updateLearnerConceptMemory(supabase, user.id, conceptId, {
        misconceptions: pc.misconceptions,
        strengths: pc.strengths,
        analogies: pc.analogies,
        personalExamples: pc.personalExamples,
        connectionsMade: pc.connectionsMade,
      });
    }
  }

  log.info(`Exploration summary for session ${sessionId}: ${parsed.discoveredConnections.length} new connections, ${parsed.openQuestions.length} open questions`);

  return jsonOk({
    summary: parsed.summary,
    discoveredConnections: parsed.discoveredConnections,
    openQuestions: parsed.openQuestions,
  });
});
