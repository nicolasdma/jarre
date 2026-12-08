import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { errorResponse } from '@/lib/api/errors';
import { isDataError } from '@/data/errors';
import { createLogger } from '@/lib/logger';
import { z } from 'zod';

const log = createLogger('Layout');

const LayoutBodySchema = z.object({
  split_position: z.number().int().min(20).max(80),
});

/**
 * PUT /api/notes/[resourceId]/layout
 * Save split pane position for the authenticated user and resource. Keeps the
 * note sections and the canvas. A resource the user may not read is 404.
 */
export const PUT = withAuth<{ resourceId: string }>(async (request, { data, params }) => {
  try {
    const { resourceId } = params;

    const body = await request.json();

    // Validate request body
    const parseResult = LayoutBodySchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: 'Invalid layout data', details: parseResult.error.issues },
        { status: 400 }
      );
    }

    await data.notes.saveLayout(resourceId, parseResult.data.split_position);

    return NextResponse.json({ success: true });
  } catch (error) {
    if (isDataError(error) && error.code !== 'unknown') return errorResponse(error);
    log.error('Error saving layout:', error);
    return NextResponse.json({ error: 'Failed to save layout' }, { status: 500 });
  }
});
