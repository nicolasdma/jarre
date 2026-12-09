import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getProfile, getSession } from '@/auth/session';
import { utcMonth } from '@/data/ports/usage';
import type { LibraryResource, LibraryUserResource } from '@/data/ports/screens';
import { Header, preloadHeader } from '@/components/header';
import { LanguageSelector } from '@/components/language-selector';
import { t, getPhaseNames, type Language } from '@/lib/translations';
import {
  orderTracks,
  parseRecentTracks,
  parseTrack,
  RECENT_TRACKS_COOKIE,
  type CurriculumTrack,
} from '@/lib/curriculum-tracks';
import { IS_MANAGED } from '@/lib/config';
import { FREE_VOICE_MINUTES } from '@/lib/constants';
import { LibraryContent } from './library-content';

export const metadata: Metadata = {
  title: 'Library — Jarre',
  description: 'Browse and manage your learning resources',
};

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
  const trackOrder = orderTracks(parseRecentTracks((await cookies()).get(RECENT_TRACKS_COOKIE)?.value));

  const { data, user } = await getSession();

  // The catalog is only readable signed in.
  if (!user) redirect('/login?redirect=/library');

  preloadHeader();

  // Everything the page reads, in one call (data.screens.library), next to the
  // profile the header reads too. The cards get only what they show: a
  // lesson's `interview` and `activate_data` are the lesson page's.
  const [profile, screen] = await Promise.all([
    getProfile(),
    data.screens.library(track, IS_MANAGED ? utcMonth() : null),
  ]);

  const lang = (profile?.language === 'en' ? 'en' : 'es') satisfies Language;
  const subscriptionStatus: string = profile?.subscription_status || 'free';

  let monthlyUsed = 0;
  let voiceMinutesUsed = 0;
  let voiceMinutesLimit = FREE_VOICE_MINUTES;
  if (IS_MANAGED && screen.usage) {
    voiceMinutesLimit = subscriptionStatus === 'active' ? Infinity : FREE_VOICE_MINUTES;
    monthlyUsed = screen.usage.tokens;
    if (subscriptionStatus !== 'active') {
      voiceMinutesUsed = Math.round((screen.usage.voice_seconds / 60) * 10) / 10;
    }
  }
  const monthlyLimit = subscriptionStatus === 'active' ? 2_000_000 : 50_000;

  const phaseNames = getPhaseNames(lang, track);

  const userProgress: Record<string, number> = {};
  for (const [conceptId, level] of Object.entries(screen.conceptLevels)) userProgress[conceptId] = parseInt(level);

  type EvalStats = {
    resourceId: string;
    bestScore: number;
    lastEvaluatedAt: string;
    evalCount: number;
  };
  const evaluationStats: Record<string, EvalStats> = {};
  // Newest first: the first one seen for a resource is its last evaluation.
  for (const e of screen.evaluations) {
    if (!e.resource_id) continue;
    const score = e.overall_score ?? 0;
    const stats = evaluationStats[e.resource_id];
    if (!stats) {
      evaluationStats[e.resource_id] = {
        resourceId: e.resource_id,
        bestScore: score,
        lastEvaluatedAt: e.completed_at ?? '',
        evalCount: 1,
      };
    } else {
      stats.bestScore = Math.max(stats.bestScore, score);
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

  for (const proj of screen.projects) {
    projectsByPhase[proj.phase] = {
      id: proj.id,
      title: proj.title,
      phase: proj.phase,
      description: proj.description,
      deliverables: proj.deliverables,
      status: proj.status ?? 'not_started',
      concepts: proj.concepts,
    };
  }

  // The user's external resources
  const userResources: LibraryUserResource[] = screen.userResources;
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

  for (const link of screen.userResourceLinks) {
    const concept = link.concept;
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

  const userResourcesByPhase: Record<string, LibraryUserResource[]> = {};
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

  // The card's optional fields are absent, not null.
  type ResourceWithStatus = Omit<
    LibraryResource,
    'hasSections' | 'hasDrills' | 'progress' | 'author' | 'description' | 'url' | 'estimated_hours'
  > & {
    author?: string;
    description?: string;
    url?: string;
    estimated_hours?: number;
    isUnlocked: boolean;
    isGenerated: boolean;
    missingPrerequisites: string[];
    conceptsTaught: string[];
    evalStats: EvalStats | null;
    relatedUserResources: RelatedUserResource[];
    progress: { activeSection: number; completedSections: number[] } | null;
    hasPractice: boolean;
  };

  const resourcesWithStatus: ResourceWithStatus[] = screen.resources.map((row) => {
    const { hasSections, hasDrills, progress: learnProgress, author, description, url, estimated_hours, ...resource } = row;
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
      author: author ?? undefined,
      description: description ?? undefined,
      url: url ?? undefined,
      estimated_hours: estimated_hours ?? undefined,
      isUnlocked,
      isGenerated: hasSections,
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
      hasPractice: hasDrills,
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
          trackOrder={trackOrder}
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
