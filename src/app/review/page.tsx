import type { Metadata } from 'next';
import { getProfile, getSession } from '@/lib/supabase/session';
import { redirect } from 'next/navigation';
import { Header, preloadHeader } from '@/components/header';
import { SectionLabel } from '@/components/ui/section-label';
import { t, type Language } from '@/lib/translations';
import { REVIEW_SESSION_CAP, todayStart } from '@/lib/review-scoring';
import { ReviewSession } from './review-session';

export const metadata: Metadata = {
  title: 'Review — Jarre',
  description: 'Spaced repetition review session for knowledge retention',
};

export default async function ReviewPage() {
  const { supabase, user } = await getSession();

  if (!user) {
    redirect('/login');
  }

  preloadHeader();

  // One round of parallel queries: the profile (shared with the header), the
  // cards reviewed today (daily cap), the cards due now and the total.
  const now = new Date().toISOString();
  const [profile, { count: reviewedToday }, { count: due }, { count: totalCards }] = await Promise.all([
    getProfile(),
    supabase
      .from('review_schedule')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .gte('last_reviewed_at', todayStart()),
    supabase
      .from('review_schedule')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .lte('next_review_at', now),
    supabase
      .from('review_schedule')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', user.id),
  ]);

  const lang = (profile?.language || 'es') as Language;

  // Due cards, capped by what is left of today's session.
  const dailyRemaining = Math.max(0, REVIEW_SESSION_CAP - (reviewedToday || 0));
  const dueCount = dailyRemaining > 0 ? Math.min(due || 0, dailyRemaining) : 0;

  return (
    <div className="min-h-screen bg-j-bg">
      <Header currentPage="review" />

      <main className="mx-auto max-w-3xl px-4 sm:px-8 py-8 sm:py-12">
        <div className="mb-8">
          <SectionLabel>FSRS</SectionLabel>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-extrabold tracking-tight text-j-text mb-2 font-[family-name:var(--j-font-display)]">
            {t('review.title', lang)}
          </h1>
          <p className="text-j-text-secondary">
            {t('review.subtitle', lang)}
          </p>
        </div>

        <ReviewSession
          dueCount={dueCount}
          totalCards={totalCards || 0}
          language={lang}
          reviewedToday={reviewedToday || 0}
        />
      </main>
    </div>
  );
}
