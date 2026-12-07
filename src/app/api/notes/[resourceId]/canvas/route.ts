import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { errorResponse } from '@/lib/api/errors';
import { isDataError } from '@/data/errors';
import { createLogger } from '@/lib/logger';
import { MAX_CANVAS_SIZE } from '@/lib/constants';

const log = createLogger('Canvas');

/**
 * PUT /api/notes/[resourceId]/canvas
 * Save canvas data for the authenticated user and resource. Keeps the note
 * sections and the layout. A resource the user may not read is 404; a canvas
 * over the size a stored note may have (under 1 MB, convex/notes.ts) is 400.
 */
export const PUT = withAuth<{ resourceId: string }>(async (request, { data, params }) => {
  try {
    const { resourceId } = params;

    const body = await request.json();
    const { canvas_data } = body;

    // Validate canvas data size
    const serialized = JSON.stringify(canvas_data ?? null);
    if (serialized.length > MAX_CANVAS_SIZE) {
      return NextResponse.json(
        { error: 'Canvas data exceeds 10MB limit' },
        { status: 400 }
      );
    }

    await data.notes.saveCanvas(resourceId, canvas_data ?? null);

    return NextResponse.json({ success: true });
  } catch (error) {
    if (isDataError(error, 'invalid')) {
      return NextResponse.json({ error: 'Canvas data exceeds the size limit' }, { status: 400 });
    }
    if (isDataError(error) && error.code !== 'unknown') return errorResponse(error);
    log.error('Error saving canvas:', error);
    return NextResponse.json({ error: 'Failed to save canvas' }, { status: 500 });
  }
});
