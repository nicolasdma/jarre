import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getProfile, getSession } from '@/lib/supabase/session';
import { Header, preloadHeader } from '@/components/header';
import { LanguageSelector } from '@/components/language-selector';
import { t, getPhaseNames, type CurriculumTrack, type Language } from '@/lib/translations';
import { IS_MANAGED } from '@/lib/config';
import { FREE_VOICE_MINUTES } from '@/lib/constants';
import { TABLES } from '@/lib/db/tables';
import { LibraryContent } from './library-content';

export const metadata: Metadata = {
  title: 'Library — Jarre',
  description: 'Browse and manage your learning resources',
};

const VALID_TRACKS: readonly CurriculumTrack[] = ['ai', 'travel', 'aventura', 'entrevistas', 'ana'] as const;

function parseTrack(value: unknown): CurriculumTrack {
  return VALID_TRACKS.includes(value as CurriculumTrack) ? (value as CurriculumTrack) : 'ai';
}

// Phases intentionally hidden from the library view per track.
// AI: phase '0' (math foundations, supplementary) and '11' (enterprise alt track).
// Travel: none — all 11 regions are primary learning path.
// Aventura, Entrevistas, Ana: none — only phases with lessons surface.
function hiddenPhasesForTrack(track: CurriculumTrack): string[] {
  return track === 'ai' ? ['0', '11'] : [];
}

function chooseDominantPhase(phases: string[]): string | null {
  if (phases.length === 0) return null;

  const frequencies = new Map<string, number>();
  for (const phase of phases) {
    const key = String(phase);
    frequencies.set(key, (frequencies.get(key) ?? 0) + 1);
  }

  return [...frequencies.entries()]
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return Number(a[0]) - Number(b[0]);
    })[0][0] ?? null;
}

export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ track?: string | string[] }>;
}) {
  const resolvedSearchParams = await searchParams;
  const trackParam = Array.isArray(resolvedSearchParams.track)
    ? resolvedSearchParams.track[0]
    : resolvedSearchParams.track;
  const track = parseTrack(trackParam);

  const { supabase, user } = await getSession();

  // The catalog is only readable signed in (RLS, migration 20261118010000).
  if (!user) redirect('/login?redirect=/library');

  preloadHeader();

  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
  const emptyRows = Promise.resolve({ data: null });

  // Only what the cards show: `interview` and `activate_data` are the lesson
  // page's (over 1 MB for the Entrevistas track). Each resource says in the
  // same row whether it has sections and drills (one row of each is enough)
  // and where this user left it.
  const resourcesSelect = `
      id, title, type, phase, author, description, url, estimated_hours, sort_order,
      resource_concepts!inner (concept_id, is_prerequisite),
      resource_sections (resource_id),
      lesson_drills (resource_id),
      learn_progress (active_section, completed_sections)
    `;

  const buildCoreResourcesQuery = () =>
    supabase
      .from(TABLES.resources)
      .select(resourcesSelect)
      .eq('is_archived', false)
      .is('created_by', null)
      .eq('track', track)
      .eq('learn_progress.user_id', user.id)
      .limit(1, { referencedTable: 'resource_sections' })
      .limit(1, { referencedTable: 'lesson_drills' })
      .order('phase')
      .order('sort_order');

  // Everything the page reads, in one round of parallel queries. None of them
  // needs another's answer.
  const [
    profile,
    { data: tokenRows },
    { data: voiceRows },
    firstResourcesResult,
    { data: progress },
    { data: evaluations },
    { data: allProjects },
    { data: projectConcepts },
    { data: projectProgress },
    { data: userResourceRows },
    { data: userResourceLinks },
  ] = await Promise.all([
    getProfile(),
    IS_MANAGED
      ? supabase
          .from(TABLES.tokenUsage)
          .select('tokens')
          .eq('user_id', user.id)
          .gte('created_at', monthStart)
          .lt('created_at', monthEnd)
      : emptyRows,
    IS_MANAGED
      ? supabase
          .from(TABLES.voiceSessions)
          .select('duration_seconds')
          .eq('user_id', user.id)
          .gte('created_at', monthStart)
          .lt('created_at', monthEnd)
      : emptyRows,
    buildCoreResourcesQuery().eq('curriculum_source', 'core'),
    supabase
      .from(TABLES.conceptProgress)
      .select('concept_id, level, concepts!inner(track)')
      .eq('user_id', user.id)
      .eq('concepts.track', track),
    supabase
      .from('evaluations')
      .select('resource_id, overall_score, completed_at')
      .eq('user_id', user.id)
      .eq('status', 'completed')
      .order('completed_at', { ascending: false }),
    supabase.from(TABLES.projects).select('id, title, phase, description, deliverables').eq('track', track),
    supabase.from(TABLES.projectConcepts).select('project_id, concept_id, concepts (name)'),
    supabase.from(TABLES.projectProgress).select('project_id, status').eq('user_id', user.id),
    supabase
      .from('user_resources')
      .select('id, title, type, status, summary, coverage_score, created_at, url')
      .eq('user_id', user.id)
      .in('status', ['completed', 'processing'])
      .order('created_at', { ascending: false }),
    // Every concept link of this user's resources, with the concept's phase and
    // track: it places each resource in a phase and cross-references the cards.
    supabase
      .from(TABLES.userResourceConcepts)
      .select('concept_id, user_resource_id, concepts (phase, track), user_resources!inner (status)')
      .eq('user_resources.user_id', user.id)
      .in('user_resources.status', ['completed', 'processing']),
  ]);

  const lang = (profile?.language || 'es') as Language;
  const subscriptionStatus: string = profile?.subscription_status || 'free';

  let monthlyUsed = 0;
  let voiceMinutesUsed = 0;
  let voiceMinutesLimit = FREE_VOICE_MINUTES;
  if (IS_MANAGED) {
    voiceMinutesLimit = subscriptionStatus === 'active' ? Infinity : FREE_VOICE_MINUTES;
    monthlyUsed = (tokenRows || []).reduce((sum, row) => sum + (row.tokens || 0), 0);
    if (subscriptionStatus !== 'active') {
      const totalSeconds = (voiceRows || []).reduce((sum, row) => sum + (row.duration_seconds || 0), 0);
      voiceMinutesUsed = Math.round((totalSeconds / 60) * 10) / 10;
    }
  }
  const monthlyLimit = subscriptionStatus === 'active' ? 2_000_000 : 50_000;

  const phaseNames = getPhaseNames(lang, track);

  // Backward compatibility: environments without the new column should still work.
  let resourcesResult = firstResourcesResult;
  if (
    resourcesResult.error &&
    (resourcesResult.error.code === '42703' ||
      resourcesResult.error.message.includes('curriculum_source'))
  ) {
    resourcesResult = await buildCoreResourcesQuery();
  }

  const { data: resources, error } = resourcesResult;

  if (error) {
    console.error('Error fetching resources:', error);
    return (
      <div className="min-h-screen bg-j-bg">
        <Header currentPage="library" />
        <main className="mx-auto max-w-6xl px-4 sm:px-8 py-12">
          <p className="font-mono text-sm text-j-error">{t('common.error', lang)}: {error.message}</p>
        </main>
      </div>
    );
  }

  const userProgress: Record<string, number> = {};
  for (const p of progress || []) userProgress[p.concept_id] = parseInt(p.level);

  type EvalStats = {
    resourceId: string;
    bestScore: number;
    lastEvaluatedAt: string;
    evalCount: number;
  };
  const evaluationStats: Record<string, EvalStats> = {};
  // Newest first: the first one seen for a resource is its last evaluation.
  for (const e of evaluations || []) {
    const stats = evaluationStats[e.resource_id];
    if (!stats) {
      evaluationStats[e.resource_id] = {
        resourceId: e.resource_id,
        bestScore: e.overall_score,
        lastEvaluatedAt: e.completed_at,
        evalCount: 1,
      };
    } else {
      stats.bestScore = Math.max(stats.bestScore, e.overall_score);
      stats.evalCount += 1;
    }
  }

  // Projects for milestones
  type ProjectWithDetails = {
    id: string;
    title: string;
    phase: string;
    description: string;
    deliverables: string[];
    status: string;
    concepts: Array<{ id: string; name: string }>;
  };
  const projectsByPhase: Record<string, ProjectWithDetails> = {};

  const progressMap: Record<string, string> = {};
  for (const p of projectProgress || []) progressMap[p.project_id] = p.status;

  const conceptsMap: Record<string, Array<{ id: string; name: string }>> = {};
  for (const pc of projectConcepts || []) {
    const concept = pc.concepts as unknown as { name: string } | null;
    (conceptsMap[pc.project_id] ??= []).push({ id: pc.concept_id, name: concept?.name || pc.concept_id });
  }

  for (const proj of allProjects || []) {
    projectsByPhase[proj.phase] = {
      id: proj.id,
      title: proj.title,
      phase: proj.phase,
      description: proj.description,
      deliverables: proj.deliverables || [],
      status: progressMap[proj.id] || 'not_started',
      concepts: conceptsMap[proj.id] || [],
    };
  }

  // The user's external resources
  type UserResourceRow = {
    id: string;
    title: string;
    type: string;
    status: string;
    summary: string | null;
    coverage_score: number | null;
    created_at: string;
    url: string | null;
  };
  const userResources: UserResourceRow[] = userResourceRows || [];
  const userResourceById = new Map(userResources.map((resource) => [resource.id, resource]));

  // A user resource goes under the phase most of its concepts of this track
  // belong to. Links to the other tracks do not count, so a video about neural
  // networks (concepts track='ai') never surfaces under a travel phase.
  const phasesByUserResourceId = new Map<string, string[]>();
  // User resource → concept links, for cross-referencing in ResourceCards.
  type RelatedUserResource = {
    id: string;
    title: string;
    type: string;
    url: string | null;
  };
  const userResourcesByConceptId = new Map<string, RelatedUserResource[]>();

  for (const link of userResourceLinks || []) {
    const concept = link.concepts as unknown as { phase: string | number; track: string } | null;
    if (concept?.track === track && concept.phase) {
      const existing = phasesByUserResourceId.get(link.user_resource_id) || [];
      existing.push(String(concept.phase));
      phasesByUserResourceId.set(link.user_resource_id, existing);
    }

    const ur = userResourceById.get(link.user_resource_id);
    if (ur && ur.status === 'completed') {
      const existing = userResourcesByConceptId.get(link.concept_id) || [];
      if (!existing.some((r) => r.id === ur.id)) {
        existing.push({ id: ur.id, title: ur.title, type: ur.type, url: ur.url });
      }
      userResourcesByConceptId.set(link.concept_id, existing);
    }
  }

  const userResourcesByPhase: Record<string, UserResourceRow[]> = {};
  for (const resource of userResources) {
    const linkedPhases = phasesByUserResourceId.get(resource.id) || [];
    // A user resource with zero concept links in this track does not belong
    // here. Excluding it prevents leakage into fallback phases on track switch.
    if (linkedPhases.length === 0) continue;
    const dominantPhase = chooseDominantPhase(linkedPhases);
    if (!dominantPhase) continue;
    if (!userResourcesByPhase[dominantPhase]) userResourcesByPhase[dominantPhase] = [];
    userResourcesByPhase[dominantPhase].push(resource);
  }

  type ResourceRow = NonNullable<typeof resources>[number];
  type ResourceWithStatus = Omit<ResourceRow, 'resource_sections' | 'lesson_drills' | 'learn_progress'> & {
    isUnlocked: boolean;
    isGenerated: boolean;
    missingPrerequisites: string[];
    conceptsTaught: string[];
    evalStats: EvalStats | null;
    relatedUserResources: RelatedUserResource[];
    progress: { activeSection: number; completedSections: number[] } | null;
    hasPractice: boolean;
  };

  const resourcesWithStatus: ResourceWithStatus[] = (resources || []).map((row) => {
    const { resource_sections: sectionRows, lesson_drills: drillRows, learn_progress: progressRows, ...resource } = row;
    const learnProgress = progressRows[0];
    const prerequisites = resource.resource_concepts
      .filter((rc: { is_prerequisite: boolean }) => rc.is_prerequisite)
      .map((rc: { concept_id: string }) => rc.concept_id);

    const conceptsTaught = resource.resource_concepts
      .filter((rc: { is_prerequisite: boolean }) => !rc.is_prerequisite)
      .map((rc: { concept_id: string }) => rc.concept_id);

    const missingPrerequisites = prerequisites.filter(
      (prereqId: string) => (userProgress[prereqId] || 0) < 1
    );

    const isUnlocked = prerequisites.length === 0 || missingPrerequisites.length === 0;

    // Collect related user resources from all concepts this resource teaches
    const seenIds = new Set<string>();
    const relatedUserResources: RelatedUserResource[] = [];
    for (const conceptId of conceptsTaught) {
      const related = userResourcesByConceptId.get(conceptId) || [];
      for (const ur of related) {
        if (!seenIds.has(ur.id)) {
          seenIds.add(ur.id);
          relatedUserResources.push(ur);
        }
      }
    }

    return {
      ...resource,
      isUnlocked,
      isGenerated: sectionRows.length > 0,
      missingPrerequisites,
      conceptsTaught,
      evalStats: evaluationStats[resource.id] || null,
      relatedUserResources,
      progress: learnProgress
        ? {
            activeSection: learnProgress.active_section ?? 1,
            completedSections: learnProgress.completed_sections ?? [],
          }
        : null,
      hasPractice: drillRows.length > 0,
    };
  });

  // Filter out only courses and specific resources from main view.
  // Videos should remain visible in their curriculum phase.
  const hiddenTypes = ['course'];
  // Legacy AI-track hidden IDs. Travel track has no analogous carve-outs.
  const hiddenIds = track === 'ai'
    ? [
        'tanenbaum-ch1', 'tanenbaum-ch5', // Distributed Systems book
        'sre-ch3', 'sre-ch4', 'sre-ch6',  // SRE book
        'hussein-backpressure', 'hussein-latency-throughput', // Unavailable videos
      ]
    : [];
  const hiddenPhases = hiddenPhasesForTrack(track);
  const visibleResources = resourcesWithStatus.filter(
    r => !hiddenTypes.includes(r.type) && !hiddenIds.includes(r.id) && !hiddenPhases.includes(r.phase)
  );

  // Supplementary resources are the ones intentionally excluded by type.
  const supplementaryResources = resourcesWithStatus.filter(
    r => hiddenTypes.includes(r.type) && !hiddenIds.includes(r.id) && !hiddenPhases.includes(r.phase)
  );

  const byPhase: Record<string, ResourceWithStatus[]> = {};
  for (const resource of visibleResources) {
    const phase = resource.phase;
    if (!byPhase[phase]) byPhase[phase] = [];
    byPhase[phase].push(resource);
  }

  const totalResources = visibleResources.length + userResources.length;
  const totalEvaluated = visibleResources.filter(r => r.evalStats !== null).length;
  const totalUnlocked = visibleResources.filter(r => r.isUnlocked).length;
  const avgScore = totalEvaluated > 0
    ? Math.round(visibleResources.filter(r => r.evalStats !== null).reduce((sum, r) => sum + r.evalStats!.bestScore, 0) / totalEvaluated)
    : 0;

  return (
    <div className="min-h-screen bg-j-bg j-bg-texture">
      <Header currentPage="library" />

      <main className="w-full pb-12 sm:pb-16">
        <LibraryContent
          byPhase={byPhase}
          projectsByPhase={projectsByPhase}
          supplementaryResources={supplementaryResources}
          userResourcesByPhase={userResourcesByPhase}
          isLoggedIn
          language={lang}
          track={track}
          phaseNames={phaseNames}
          showPlanBanner={IS_MANAGED}
          subscriptionStatus={subscriptionStatus}
          monthlyUsed={monthlyUsed}
          monthlyLimit={monthlyLimit}
          voiceMinutesUsed={voiceMinutesUsed}
          voiceMinutesLimit={voiceMinutesLimit}
          totalResources={totalResources}
          totalUnlocked={totalUnlocked}
          totalEvaluated={totalEvaluated}
          avgScore={avgScore}
        />
      </main>

      {/* Settings */}
      <div className="grid gap-0 lg:grid-cols-4">
        <div className="hidden border-r border-j-border lg:block" />
        <div className="mt-8 border-t border-j-border px-4 pt-8 sm:px-8 lg:col-span-3 lg:px-10">
          <p className="font-mono text-[10px] tracking-[0.2em] text-j-text-tertiary uppercase mb-4">
            {t('dashboard.settings', lang)}
          </p>
          <LanguageSelector currentLanguage={lang} />
        </div>
      </div>

      {/* Footer */}
      <footer className="mt-8 border-t border-j-border py-8">
        <div className="grid gap-0 lg:grid-cols-4">
          <div className="hidden border-r border-j-border lg:block" />
          <div className="px-4 sm:px-8 lg:col-span-3 lg:px-10">
            <p className="font-mono text-[10px] tracking-[0.2em] text-j-text-tertiary uppercase text-center">
              Jarre · {lang === 'es' ? 'Conocimiento Profundo' : 'Deep Knowledge'} · {new Date().getFullYear()}
            </p>
          </div>
        </div>
      </footer>

    </div>
  );
}
