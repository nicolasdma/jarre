import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/middleware';
import { createLogger } from '@/lib/logger';

const log = createLogger('Projects');

/**
 * GET /api/projects
 * Returns all projects with their concept mappings and user progress.
 */
export const GET = withAuth(async (_request, { data }) => {
  try {
    let projects;
    try {
      projects = await data.progress.projects();
    } catch (error) {
      log.error('Error fetching projects:', error);
      return NextResponse.json({ error: 'Failed to fetch projects' }, { status: 500 });
    }

    const result = projects.map(({ project, progress, concepts }) => ({
      id: project.id,
      title: project.title,
      phase: project.phase,
      description: project.description,
      deliverables: project.deliverables,
      status: progress?.status || 'not_started',
      startedAt: progress?.started_at || null,
      completedAt: progress?.completed_at || null,
      concepts,
    }));

    return NextResponse.json({ projects: result });
  } catch (error) {
    log.error('Unexpected error:', error);
    return NextResponse.json(
      { error: (error as Error).message || 'Internal server error' },
      { status: 500 }
    );
  }
});
