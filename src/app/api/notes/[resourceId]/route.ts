import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { errorResponse } from '@/lib/api/errors';
import { isDataError } from '@/data/errors';
import { createLogger } from '@/lib/logger';
import { z } from 'zod';

const log = createLogger('Notes');

// Validation schema for sections
const NoteSubsectionSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(100),
  order: z.number().int().min(0),
  content: z.string().max(50000), // ~50KB max per subsection
});

const NoteSectionSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(100),
  order: z.number().int().min(0),
  subsections: z.array(NoteSubsectionSchema),
});

const NotesBodySchema = z.object({
  sections: z.array(NoteSectionSchema),
});

/**
 * GET /api/notes/[resourceId]
 * Fetch notes for the authenticated user and resource
 */
export const GET = withAuth<{ resourceId: string }>(async (_request, { data, params }) => {
  try {
    return NextResponse.json({ sections: await data.notes.sections(params.resourceId) });
  } catch (error) {
    log.error('Error fetching notes:', error);
    return NextResponse.json({ error: 'Failed to fetch notes' }, { status: 500 });
  }
});

/**
 * PUT /api/notes/[resourceId]
 * Upsert notes for the authenticated user and resource. Keeps the canvas and
 * the layout. A resource the user may not read is 404; notes over the size a
 * stored note may have are 400.
 */
export const PUT = withAuth<{ resourceId: string }>(async (request, { data, params }) => {
  try {
    const { resourceId } = params;

    const body = await request.json();

    // Validate request body
    const parseResult = NotesBodySchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: 'Invalid notes format', details: parseResult.error.issues },
        { status: 400 }
      );
    }

    const { sections } = parseResult.data;

    await data.notes.saveSections(resourceId, sections);

    return NextResponse.json({ success: true, sections });
  } catch (error) {
    if (isDataError(error, 'invalid')) {
      return NextResponse.json({ error: 'Notes exceed the size limit' }, { status: 400 });
    }
    if (isDataError(error) && error.code !== 'unknown') return errorResponse(error);
    log.error('Error saving notes:', error);
    return NextResponse.json({ error: 'Failed to save notes' }, { status: 500 });
  }
});
