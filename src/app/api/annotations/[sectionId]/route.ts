import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { errorResponse } from '@/lib/api/errors';
import { isDataError } from '@/data/errors';
import { createLogger } from '@/lib/logger';

const log = createLogger('Annotations');

/**
 * What a failed call answers: what the data layer refused keeps its status
 * (someone else's or a missing annotation, or a missing section, is 404);
 * anything else is a 500 with the route's own message.
 */
function failure(error: unknown, what: string, message: string): NextResponse {
  if (isDataError(error) && error.code !== 'unknown') return errorResponse(error);
  log.error(`${what} error:`, error);
  return NextResponse.json({ error: message }, { status: 500 });
}

/**
 * GET /api/annotations/[sectionId]
 * Fetch all annotations for the current user + section.
 */
export const GET = withAuth<{ sectionId: string }>(async (_request, { data, params }) => {
  try {
    return NextResponse.json(await data.notes.annotations(params.sectionId));
  } catch (error) {
    return failure(error, 'GET', 'Failed to fetch annotations');
  }
});

/**
 * POST /api/annotations/[sectionId]
 * Create a new annotation.
 * - Highlight: { selectedText, prefix, suffix, segmentIndex, note? }
 * - Free note: { note } (no selectedText)
 */
export const POST = withAuth<{ sectionId: string }>(async (request, { data, params }) => {
  try {
    const { sectionId } = params;

    const body = await request.json();
    const { selectedText, prefix, suffix, segmentIndex, note } = body;

    const isHighlight = typeof selectedText === 'string' && selectedText.length > 0;

    if (isHighlight && typeof segmentIndex !== 'number') {
      return NextResponse.json({ error: 'Missing segmentIndex for highlight' }, { status: 400 });
    }

    if (!isHighlight && (!note || typeof note !== 'string')) {
      return NextResponse.json({ error: 'Free notes require a note body' }, { status: 400 });
    }

    const annotation = await data.notes.createAnnotation(sectionId, {
      selected_text: isHighlight ? selectedText : '',
      prefix: typeof prefix === 'string' ? prefix : '',
      suffix: typeof suffix === 'string' ? suffix : '',
      segment_index: typeof segmentIndex === 'number' ? segmentIndex : 0,
      note: typeof note === 'string' && note ? note : null,
    });

    log.info(`Created annotation ${annotation.id} for section ${sectionId}`);
    return NextResponse.json(annotation, { status: 201 });
  } catch (error) {
    return failure(error, 'POST', 'Failed to create annotation');
  }
});

/**
 * PATCH /api/annotations/[sectionId]
 * Update an annotation's note.
 * Body: { annotationId, note }
 */
export const PATCH = withAuth<{ sectionId: string }>(async (request, { data }) => {
  try {
    const { annotationId, note } = await request.json();

    if (!annotationId || typeof annotationId !== 'string') {
      return NextResponse.json({ error: 'Missing annotationId' }, { status: 400 });
    }

    return NextResponse.json(await data.notes.updateAnnotation(annotationId, typeof note === 'string' ? note : null));
  } catch (error) {
    return failure(error, 'PATCH', 'Failed to update annotation');
  }
});

/**
 * DELETE /api/annotations/[sectionId]
 * Remove an annotation.
 * Body: { annotationId }
 *
 * Deleting an annotation that is not there (already gone, or someone else's)
 * answers success, as the filtered Postgres delete did.
 */
export const DELETE = withAuth<{ sectionId: string }>(async (request, { data }) => {
  try {
    const { annotationId } = await request.json();

    if (!annotationId || typeof annotationId !== 'string') {
      return NextResponse.json({ error: 'Missing annotationId' }, { status: 400 });
    }

    try {
      await data.notes.removeAnnotation(annotationId);
    } catch (error) {
      if (!isDataError(error, 'not_found')) throw error;
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return failure(error, 'DELETE', 'Failed to delete annotation');
  }
});
