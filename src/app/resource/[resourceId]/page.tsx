import type { Metadata } from 'next';
import { getProfile, getSession } from '@/lib/supabase/session';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { StudyView } from './study-view';
import { t, type Language } from '@/lib/translations';
import { resourcesWithDrills } from '@/lib/lessons/drills';

export async function generateMetadata({ params }: { params: Promise<{ resourceId: string }> }): Promise<Metadata> {
  const { resourceId } = await params;
  return {
    title: `${resourceId} — Jarre`,
    description: 'Study resource with sections, notes, and evaluations',
  };
}

interface PageProps {
  params: Promise<{ resourceId: string }>;
}

export default async function ResourcePage({ params }: PageProps) {
  const { resourceId } = await params;
  const { supabase, user } = await getSession();

  if (!user) {
    redirect(`/login?redirect=/resource/${resourceId}`);
  }

  // Everything the page reads, in one round of parallel queries: the profile
  // (language), the resource, the user's notes for it and whether it has drills.
  const [profile, { data: resource, error: resourceError }, { data: notesData }, drillResources] =
    await Promise.all([
      getProfile(),
      supabase
        .from('resources')
        .select('title, url, start_page, end_page')
        .eq('id', resourceId)
        .single(),
      // The user's notes for this resource (canvas data and split position)
      supabase
        .from('resource_notes')
        .select('canvas_data, split_position')
        .eq('user_id', user.id)
        .eq('resource_id', resourceId)
        .single(),
      resourcesWithDrills(supabase, [resourceId]),
    ]);

  const lang = (profile?.language || 'es') as Language;

  if (resourceError || !resource) {
    return (
      <div className="flex h-screen items-center justify-center bg-stone-100">
        <div className="text-center">
          <p className="mb-4 text-red-600">{t('resource.notFound', lang)}</p>
          <Link href="/library" className="text-blue-600 hover:underline">
            {t('resource.backToLibrary', lang)}
          </Link>
        </div>
      </div>
    );
  }

  const hasDrills = drillResources.has(resourceId);

  const canvasData = notesData?.canvas_data ?? null;
  const splitPosition = notesData?.split_position ?? 50;

  return (
    <div className="relative h-screen w-screen overflow-hidden">
      {/* Full-screen Study View */}
      <StudyView
        resourceId={resourceId}
        resourceUrl={resource.url}
        resourceTitle={resource.title}
        startPage={resource.start_page}
        endPage={resource.end_page}
        initialCanvasData={canvasData}
        initialSplitPosition={splitPosition}
        language={lang}
      />

      {/* Minimal floating nav - top left */}
      <div className="absolute left-3 top-3 z-50 flex items-center gap-2">
        <Link
          href="/library"
          className="flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm hover:bg-black/80"
          title={t('resource.backToLibrary', lang)}
        >
          ←
        </Link>
        <span className="rounded-full bg-black/60 px-3 py-1 text-xs text-white backdrop-blur-sm">
          {resource.title}
        </span>
      </div>

      {/* Action buttons - top right */}
      <div className="absolute right-3 top-3 z-50 flex items-center gap-2">
        {hasDrills && (
          <Link
            href={`/learn/${resourceId}?step=practice`}
            className="rounded-full bg-j-accent/90 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-sm hover:bg-j-accent"
          >
            🎧 Practicar
          </Link>
        )}
        <Link
          href={`/learn/${resourceId}`}
          className="rounded-full bg-amber-600/80 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-sm hover:bg-amber-600"
          title="Explicación profunda"
        >
          💡 Aprender
        </Link>
        <Link
          href={`/learn/${resourceId}`}
          className="rounded-full bg-black/60 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-sm hover:bg-black/80"
        >
          {t('resource.evaluate', lang)}
        </Link>
      </div>
    </div>
  );
}
