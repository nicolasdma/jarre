import type { Metadata } from 'next';
import { getProfile, getSession } from '@/auth/session';
import { redirect } from 'next/navigation';
import { Header, preloadHeader } from '@/components/header';
import { SectionLabel } from '@/components/ui/section-label';
import { t, type Language } from '@/lib/translations';
import { countsNow, dueInSession } from '@/lib/review/counts';
import { ReviewSession } from './review-session';

export const metadata: Metadata = {
  title: 'Review — Jarre',
  description: 'Spaced repetition review session for knowledge retention',
};

export default async function ReviewPage() {
  const { data, user } = await getSession();

  if (!user) {
    redirect('/login');
  }

  preloadHeader();

  // The profile (shared with the header) and one read of the counts: cards
  // reviewed today (daily cap), due now and the stored total.
  const [profile, counts] = await Promise.all([getProfile(), data.review.sessionCounts(countsNow())]);

  const lang = (profile?.language || 'es') as Language;
  const reviewedToday = counts.reviewedToday;
  const totalCards = counts.total;

  // Due cards, capped by what is left of today's session.
  const dueCount = dueInSession(counts);

  return (
    <div className="min-h-screen bg-j-bg">
      <Header currentPage="review" />

      <main className="mx-auto max-w-3xl px-4 sm:px-8 py-8 sm:py-12">
        <div className="mb-8">
          <SectionLabel>{lang === 'es' ? 'Memoria' : 'Memory'}</SectionLabel>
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
