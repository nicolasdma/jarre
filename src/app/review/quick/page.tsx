import type { Metadata } from 'next';
import { getProfile, getSession } from '@/auth/session';
import { redirect } from 'next/navigation';
import { Header, preloadHeader } from '@/components/header';
import { SectionLabel } from '@/components/ui/section-label';
import type { Language } from '@/lib/translations';
import { QuickReviewSession } from './quick-review-session';

export const metadata: Metadata = {
  title: 'Quick Review — Jarre',
  description: 'Practice with random cards from unlocked concepts',
};

export default async function QuickReviewPage() {
  const { user } = await getSession();

  if (!user) {
    redirect('/login');
  }

  // The header's queries start now; the profile is the one it reads too.
  preloadHeader();
  const profile = await getProfile();

  const lang = (profile?.language || 'es') as Language;

  return (
    <div className="min-h-screen bg-j-bg">
      <Header currentPage="review" />
      <main className="mx-auto max-w-3xl px-4 sm:px-8 py-8 sm:py-12">
        <div className="mb-8">
          <SectionLabel>REPASO</SectionLabel>
          <h1 className="text-3xl sm:text-4xl font-bold text-j-text mb-2">
            {lang === 'es' ? 'Repaso Rápido' : 'Quick Review'}
          </h1>
          <p className="text-j-text-secondary">
            {lang === 'es'
              ? 'Practica con tarjetas aleatorias de conceptos desbloqueados'
              : 'Practice with random cards from unlocked concepts'}
          </p>
        </div>
        <QuickReviewSession language={lang} />
      </main>
    </div>
  );
}
