import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { createLogger } from '@/lib/logger';
import { computeNewLevelFromProject } from '@/lib/mastery';
import type { ProjectStatus } from '@/data/ports/progress';

const log = createLogger('Projects/UpdateStatus');

const STATUSES: readonly ProjectStatus[] = ['not_started', 'in_progress', 'completed'];

/**
 * POST /api/projects/[projectId]/update-status
 * Update project status. When completing, trigger mastery level 2 for mapped concepts.
 *
 * Body: { status: 'not_started' | 'in_progress' | 'completed' }
 */
export const POST = withAuth<{ projectId: string }>(async (request, { data, params }) => {
  try {
    const { projectId } = params;
    const body = await request.json();
    const { status } = body;

    if (!STATUSES.includes(status)) {
      return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
    }

    const current = await data.progress.projectLevels(projectId);
    if (!current) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    // Completing a project advances each mapped concept the rule allows
    // (src/lib/mastery.ts); the save applies a change only if the level did
    // not move in the meantime.
    const advance =
      status === 'completed'
        ? current.concepts.flatMap(({ concept_id, level }) => {
            const next = computeNewLevelFromProject(Number(level));
            return next > Number(level) ? [{ concept_id, from: level, to: String(next) as typeof level }] : [];
          })
        : [];

    let advancedConcepts: string[];
    try {
      const saved = await data.progress.setProjectStatus({ project_id: projectId, status, advance });
      if (!saved) {
        return NextResponse.json({ error: 'Project not found' }, { status: 404 });
      }
      advancedConcepts = saved.advanced;
    } catch (error) {
      log.error('Error upserting progress:', error);
      return NextResponse.json({ error: 'Failed to update progress' }, { status: 500 });
    }

    log.info(
      `Project ${projectId} → ${status}. Advanced concepts: [${advancedConcepts.join(', ')}]`
    );

    return NextResponse.json({
      status,
      advancedConcepts,
    });
  } catch (error) {
    log.error('Unexpected error:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Internal server error' },
      { status: 500 }
    );
  }
});
