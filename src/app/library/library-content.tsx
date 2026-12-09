'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { FolderTree, Layers } from 'lucide-react';
import { t, type Language } from '@/lib/translations';
import {
  noteTrackUsed,
  parseRecentTracks,
  RECENT_TRACKS_COOKIE,
  RECENT_TRACKS_MAX_AGE_S,
  serializeRecentTracks,
  type CurriculumTrack,
} from '@/lib/curriculum-tracks';
import { UNIFIED_INTAKE_ENABLED } from '@/lib/config';
import { ResourceCard } from './resource-card';
import { UserResourceCard } from './user-resource-card';
import { ProjectMilestone } from './project-milestone';
import { InsightBar } from '@/components/insights/InsightBar';
import { UnifiedIntakePanel } from './unified-intake-panel';
import { PlanBanner } from '@/components/billing/plan-banner';

interface EvalStats {
  resourceId: string;
  bestScore: number;
  lastEvaluatedAt: string;
  evalCount: number;
}

interface RelatedUserResource {
  id: string;
  title: string;
  type: string;
  url: string | null;
}

interface ResourceWithStatus {
  id: string;
  title: string;
  type: string;
  phase: string;
  author?: string;
  description?: string;
  url?: string;
  estimated_hours?: number;
  sort_order?: number;
  isUnlocked: boolean;
  isGenerated: boolean;
  missingPrerequisites: string[];
  conceptsTaught: string[];
  evalStats: EvalStats | null;
  relatedUserResources: RelatedUserResource[];
  hasPractice?: boolean;
}

interface ProjectWithDetails {
  id: string;
  title: string;
  phase: string;
  description: string;
  deliverables: string[];
  status: string;
  concepts: Array<{ id: string; name: string }>;
}

interface UserResource {
  id: string;
  title: string;
  type: string;
  status: string;
  summary: string | null;
  coverage_score: number | null;
  created_at: string;
  url: string | null;
}

interface LibraryContentProps {
  byPhase: Record<string, ResourceWithStatus[]>;
  projectsByPhase: Record<string, ProjectWithDetails>;
  supplementaryResources: ResourceWithStatus[];
  userResourcesByPhase: Record<string, UserResource[]>;
  isLoggedIn: boolean;
  language: Language;
  track: CurriculumTrack;
  /** Every track once, most recently used first (from the server, so the tabs render in order). */
  trackOrder: CurriculumTrack[];
  phaseNames: Record<string, string>;
  showPlanBanner: boolean;
  subscriptionStatus: string;
  monthlyUsed: number;
  monthlyLimit: number;
  voiceMinutesUsed: number;
  voiceMinutesLimit: number;
  totalResources: number;
  totalUnlocked: number;
  totalEvaluated: number;
  avgScore: number;
}

type ActiveCurriculumPhase = 'all' | string;

/** Moves `track` to the front of the recently-used cookie the server orders the tabs by. */
function rememberTrack(track: CurriculumTrack): void {
  const raw = document.cookie
    .split('; ')
    .find((part) => part.startsWith(`${RECENT_TRACKS_COOKIE}=`))
    ?.slice(RECENT_TRACKS_COOKIE.length + 1);
  const recent = noteTrackUsed(parseRecentTracks(raw ? decodeURIComponent(raw) : null), track);
  document.cookie = `${RECENT_TRACKS_COOKIE}=${encodeURIComponent(serializeRecentTracks(recent))}; path=/; max-age=${RECENT_TRACKS_MAX_AGE_S}; samesite=lax`;
}

function parseInitialSession(value: string | null): ActiveCurriculumPhase | null {
  if (!value) return null;
  if (value === 'resources' || value === 'courses' || value === 'external') return 'all';
  if (value === 'all' || /^\d+(?:\.\d+)?$/.test(value)) return value;
  return null;
}

export function LibraryContent({
  byPhase,
  projectsByPhase,
  supplementaryResources,
  userResourcesByPhase,
  isLoggedIn,
  language,
  track,
  trackOrder,
  phaseNames,
  showPlanBanner,
  subscriptionStatus,
  monthlyUsed,
  monthlyLimit,
  voiceMinutesUsed,
  voiceMinutesLimit,
  totalResources,
  totalUnlocked,
  totalEvaluated,
  avgScore,
}: LibraryContentProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  // Arriving on a track by link also counts as using it.
  useEffect(() => {
    rememberTrack(track);
  }, [track]);

  const handleTrackChange = (next: CurriculumTrack) => {
    if (next === track) return;
    // Before navigating, so the next render already lists it first.
    rememberTrack(next);
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'ai') {
      params.delete('track');
    } else {
      params.set('track', next);
    }
    // Track change resets phase selector to 'all' — they live in separate curricula.
    params.delete('tab');
    const query = params.toString();
    router.push(query ? `/library?${query}` : '/library');
  };

  const trackLabel =
    track === 'travel'
      ? (language === 'es' ? 'Sudamérica' : 'South America')
      : track === 'aventura'
        ? (language === 'es' ? 'Expediciones' : 'Expeditions')
        : track === 'entrevistas'
          ? (language === 'es' ? 'Entrevistas' : 'Interviews')
          : track === 'ana'
            ? t('track.ana', language)
            : 'AI Engineering';
  const [activeCurriculumPhase, setActiveCurriculumPhase] = useState<ActiveCurriculumPhase>('all');
  const [hydrated, setHydrated] = useState(false);

  const phases = useMemo(() => {
    const keys = new Set([...Object.keys(byPhase), ...Object.keys(userResourcesByPhase)]);
    return [...keys].sort((a, b) => Number(a) - Number(b));
  }, [byPhase, userResourcesByPhase]);

  useEffect(() => {
    const tab = searchParams.get('tab');
    const fromUrl = parseInitialSession(tab);
    const fromStorage = parseInitialSession(localStorage.getItem('jarre-library-session'));
    const initial = fromUrl || fromStorage || 'all';

    // Initial hydration from URL/localStorage.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setActiveCurriculumPhase(initial);
    setHydrated(true);
  }, [searchParams]);

  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem('jarre-library-session', activeCurriculumPhase);
  }, [activeCurriculumPhase, hydrated]);

  const resolvedActivePhase: ActiveCurriculumPhase =
    activeCurriculumPhase === 'all' || phases.includes(activeCurriculumPhase)
      ? activeCurriculumPhase
      : 'all';

  const visiblePhases = resolvedActivePhase === 'all' ? phases : [resolvedActivePhase];

  const countByPhase = (phase: string): number => {
    const coreCount = byPhase[phase]?.length ?? 0;
    const externalCount = userResourcesByPhase[phase]?.length ?? 0;
    return coreCount + externalCount;
  };

  const totalSessionResources = phases.reduce((sum, phase) => sum + countByPhase(phase), 0);

  return (
    <div className="grid grid-cols-1 gap-0 lg:grid-cols-4">
      <aside className="border-b border-j-border lg:col-span-1 lg:border-r lg:border-b-0">
        <div className="p-4 sm:p-5 lg:sticky lg:top-[74px] lg:h-[calc(100vh-74px)] lg:overflow-y-auto">
          <p className="font-mono text-[10px] tracking-[0.2em] text-j-text-tertiary uppercase">
            {language === 'es' ? 'Currículas' : 'Curricula'}
          </p>

          <div
            role="tablist"
            aria-label={language === 'es' ? 'Selector de currícula' : 'Curriculum selector'}
            className="mt-3 flex flex-wrap border border-j-border bg-j-bg"
          >
            {trackOrder.map((id) => (
              <TrackTab
                key={id}
                active={track === id}
                label={t(`track.${id}`, language)}
                onClick={() => handleTrackChange(id)}
              />
            ))}
          </div>

          <div className="mt-4 border border-j-border bg-j-bg">
            <div className="flex items-center gap-2 border-b border-j-border px-3 py-2">
              <FolderTree size={14} className="text-j-accent" />
              <span className="font-mono text-[11px] tracking-[0.12em] text-j-text uppercase">
                {trackLabel}
              </span>
            </div>

            <nav className="space-y-1 p-2">
              <SessionButton
                active={resolvedActivePhase === 'all'}
                onClick={() => setActiveCurriculumPhase('all')}
                label={language === 'es' ? 'TODAS' : 'ALL'}
                count={totalSessionResources}
              />

              {phases.map((phase) => {
                const phaseLabel = `${phase.toString().padStart(2, '0')} ${phaseNames[phase] || `${t('resource.phase', language)} ${phase}`}`;
                return (
                  <SessionButton
                    key={phase}
                    active={resolvedActivePhase === phase}
                    onClick={() => setActiveCurriculumPhase(phase)}
                    label={phaseLabel}
                    count={countByPhase(phase)}
                  />
                );
              })}
            </nav>
          </div>

          <div className="mt-4 flex items-center gap-2 text-xs text-j-text-tertiary">
            <Layers size={14} />
            <span>
              {totalSessionResources} {totalSessionResources === 1 ? t('library.resource', language) : t('library.resources', language)}
            </span>
          </div>
        </div>
      </aside>

      <div className="px-4 pb-8 pt-6 sm:px-8 lg:col-span-3 lg:px-10">
        {showPlanBanner && (
          <div className="mb-4">
            <PlanBanner
              status={subscriptionStatus}
              used={monthlyUsed}
              limit={monthlyLimit}
              voiceMinutesUsed={voiceMinutesUsed}
              voiceMinutesLimit={voiceMinutesLimit}
              language={language}
            />
          </div>
        )}

        {!isLoggedIn && (
          <p className="mb-4 text-sm text-j-warm-dark">
            <Link href="/login" className="underline hover:text-j-accent transition-colors">
              {t('common.signin', language)}
            </Link>{' '}
            {t('library.signInPrompt', language)}
          </p>
        )}

        {isLoggedIn && (
          <div className="mb-2 flex flex-wrap items-center gap-x-2.5 gap-y-2 border-y border-j-border/50 py-3 sm:gap-x-6">
            <StatChip value={totalResources} label={t('library.resources', language)} />
            <span className="text-j-border">·</span>
            <StatChip value={totalUnlocked} label={language === 'es' ? 'disponibles' : 'available'} accent />
            <span className="text-j-border">·</span>
            <StatChip value={totalEvaluated} label={language === 'es' ? 'evaluados' : 'evaluated'} accent />
            {avgScore > 0 && (
              <>
                <span className="text-j-border">·</span>
                <StatChip value={`${avgScore}%`} label={language === 'es' ? 'promedio' : 'avg'} warm />
              </>
            )}
          </div>
        )}

        {isLoggedIn && <InsightBar language={language} />}

        {UNIFIED_INTAKE_ENABLED && (
          <UnifiedIntakePanel
            language={language}
            onResourceAdded={() => router.refresh()}
          />
        )}

        {/* A curriculum with nothing in it yet: say so, instead of a blank page under three zeros. */}
        {totalResources === 0 && visiblePhases.length === 0 && (
          <div className="mt-8 border border-dashed border-j-border p-6 text-center sm:p-10" data-testid="library-empty">
            <p className="text-sm text-j-text-secondary">
              {language === 'es'
                ? 'Esta currícula todavía no tiene lecciones.'
                : 'This curriculum has no lessons yet.'}
            </p>
            <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.15em] text-j-text-tertiary">
              {language === 'es' ? 'Elegí otra en Currículas' : 'Pick another one under Curricula'}
            </p>
          </div>
        )}

        {visiblePhases.map((phase) => {
          const phaseResources = byPhase[phase] || [];
          const phaseExternalResources = userResourcesByPhase[phase] || [];
          const phaseCount = phaseResources.length + phaseExternalResources.length;

          return (
            <section key={phase} className="mb-16">
              <div className="mb-6 flex items-center gap-3">
                <span className="font-mono text-2xl font-light text-j-border sm:text-3xl">
                  {phase.toString().padStart(2, '0')}
                </span>
                <div>
                  <h2 className="text-xl font-medium text-j-text">
                    {phaseNames[phase] || `${t('resource.phase', language)} ${phase}`}
                  </h2>
                  <p className="mt-1 font-mono text-[10px] tracking-[0.15em] text-j-text-tertiary uppercase">
                    {phaseCount} {phaseCount === 1 ? t('library.resource', language) : t('library.resources', language)}
                  </p>
                </div>
              </div>

              {phaseResources.length > 0 && (
                <div className="mb-8">
                  <p className="mb-3 font-mono text-[10px] tracking-[0.2em] text-j-text-tertiary uppercase">
                    {language === 'es' ? 'Ruta Base' : 'Core Curriculum'}
                  </p>
                  <div className="grid grid-cols-1 gap-4 sm:gap-6 sm:grid-cols-2 lg:grid-cols-3">
                    {phaseResources.map((resource) => (
                      <ResourceCard
                        key={resource.id}
                        resource={resource}
                        isLoggedIn={isLoggedIn}
                        language={language}
                      />
                    ))}
                  </div>
                </div>
              )}

              {phaseExternalResources.length > 0 && (
                <div className="mb-8">
                  <p className="mb-3 font-mono text-[10px] tracking-[0.2em] text-j-text-tertiary uppercase">
                    {language === 'es' ? 'Recursos Añadidos' : 'Added Resources'}
                  </p>
                  <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                    {phaseExternalResources.map((resource) => (
                      <UserResourceCard key={resource.id} resource={resource} language={language} />
                    ))}
                  </div>
                </div>
              )}

              {phaseCount === 0 && (
                <div className="border border-dashed border-j-border p-6 text-center sm:p-10">
                  <p className="text-sm text-j-text-secondary">
                    {language === 'es'
                      ? 'Todavía no hay recursos en esta fase.'
                      : 'No resources yet in this phase.'}
                  </p>
                </div>
              )}

              {isLoggedIn && projectsByPhase[phase] && (
                <ProjectMilestone
                  project={projectsByPhase[phase]}
                  isLoggedIn={isLoggedIn}
                  language={language}
                />
              )}
            </section>
          );
        })}

        {resolvedActivePhase === 'all' && supplementaryResources.length > 0 && (
          <details className="group mb-16 border border-j-border">
            <summary className="list-none">
              <div className="flex items-center gap-3 p-4 transition-colors hover:bg-j-bg-hover">
                <span className="font-mono text-[10px] tracking-[0.2em] text-j-text-tertiary uppercase">
                  {language === 'es' ? 'Recursos Complementarios' : 'Supplementary Resources'}
                </span>
                <span className="text-xs text-j-text-tertiary">({supplementaryResources.length})</span>
                <span className="ml-auto text-j-text-tertiary transition-transform group-open:rotate-180">▼</span>
              </div>
            </summary>
            <div className="border-t border-j-border p-4 sm:p-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {supplementaryResources.map((resource) => (
                  <a
                    key={resource.id}
                    href={resource.url || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group/item flex items-start gap-3 border border-j-border p-4 transition-colors hover:border-j-accent"
                  >
                    <span className="text-lg">▶</span>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm text-j-text transition-colors group-hover/item:text-j-accent">
                        {resource.title}
                      </p>
                      {resource.author && (
                        <p className="mt-1 text-xs text-j-text-tertiary">{resource.author}</p>
                      )}
                    </div>
                  </a>
                ))}
              </div>
            </div>
          </details>
        )}
      </div>
    </div>
  );
}

function TrackTab({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`min-h-[44px] flex-auto px-1.5 py-2 font-mono text-[11px] tracking-[0.08em] uppercase transition-colors sm:min-h-0 sm:flex-1 sm:px-3 sm:tracking-[0.18em] ${
        active
          ? 'bg-j-accent/10 text-j-accent'
          : 'text-j-text-tertiary hover:bg-j-bg-hover hover:text-j-text'
      }`}
    >
      {label}
    </button>
  );
}

function SessionButton({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-[44px] w-full items-center justify-between gap-2 px-2.5 py-2 text-left font-mono text-[10px] tracking-[0.13em] uppercase transition-colors sm:min-h-0 ${
        active
          ? 'bg-j-accent/10 text-j-accent'
          : 'text-j-text-tertiary hover:bg-j-bg-hover hover:text-j-text'
      }`}
    >
      <span className="line-clamp-1">{label}</span>
      <span className="text-[9px]">{count}</span>
    </button>
  );
}

function StatChip({
  value,
  label,
  accent,
  warm,
}: {
  value: number | string;
  label: string;
  accent?: boolean;
  warm?: boolean;
}) {
  const valueColor = warm
    ? 'text-j-warm-dark'
    : accent
      ? 'text-j-accent'
      : 'text-j-text';

  return (
    <div className="flex items-baseline gap-1.5">
      <span className={`font-mono text-sm font-medium ${valueColor}`}>{value}</span>
      <span className="font-mono text-[10px] tracking-[0.15em] uppercase text-j-text-tertiary">{label}</span>
    </div>
  );
}
