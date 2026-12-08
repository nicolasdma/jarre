import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { createLogger } from '@/lib/logger';

const log = createLogger('Learn/Progress');

/**
 * GET /api/learn/progress?resourceId=xxx
 * Returns the user's saved learn progress for a resource, or null.
 */
export const GET = withAuth(async (request, { data }) => {
  try {
    const { searchParams } = new URL(request.url);
    const resourceId = searchParams.get('resourceId');

    if (!resourceId) {
      return NextResponse.json({ error: 'Missing resourceId' }, { status: 400 });
    }

    let progress;
    try {
      progress = await data.progress.learn(resourceId);
    } catch (error) {
      log.error('GET error:', error);
      return NextResponse.json({ error: 'Failed to fetch progress' }, { status: 500 });
    }

    if (!progress) {
      return NextResponse.json(null);
    }

    return NextResponse.json({
      currentStep: progress.current_step,
      activeSection: progress.active_section,
      completedSections: progress.completed_sections,
      sectionState: progress.section_state,
      reviewState: progress.review_state,
    });
  } catch (error) {
    log.error('GET unexpected error:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Failed to fetch progress' },
      { status: 500 }
    );
  }
});

/**
 * POST /api/learn/progress
 * Upserts learn progress for a resource, awarding XP for each newly
 * completed section in the same save.
 *
 * Body: { resourceId, currentStep, activeSection, completedSections, sectionState, reviewState }
 */
export const POST = withAuth(async (request, { data }) => {
  try {
    const body = await request.json();
    const { resourceId, currentStep, activeSection, completedSections, sectionState, reviewState } = body;

    if (!resourceId || !currentStep) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    try {
      await data.progress.saveLearn({
        resource_id: resourceId,
        current_step: currentStep,
        active_section: activeSection ?? 0,
        completed_sections: completedSections ?? [],
        section_state: sectionState ?? {},
        review_state: reviewState ?? null,
      });
    } catch (error) {
      log.error('POST upsert error:', error);
      return NextResponse.json({ error: 'Failed to save progress' }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    log.error('POST unexpected error:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Failed to save progress' },
      { status: 500 }
    );
  }
});
