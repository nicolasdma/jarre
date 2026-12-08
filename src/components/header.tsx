import { cache } from 'react';
import Link from 'next/link';
import { getProfile, getSession } from '@/auth/session';
import { authMode } from '@/lib/auth-mode';
import { LogoutButton } from '@/components/logout-button';
import { ThemeToggle } from '@/components/theme-toggle';
import { MobileNav } from '@/components/mobile-nav';
import { ScrollHeader } from '@/components/scroll-header';
import { countsNow, dueInSession } from '@/lib/review/counts';
import { t, type Language } from '@/lib/translations';

interface HeaderProps {
  currentPage?: 'home' | 'library' | 'review' | 'mi-sistema';
}

/**
 * What the header shows about the user: profile badges and how many cards are
 * due today. Read once per render, two reads at once: the profile and the
 * review counts (reviewed today and due now, each read only up to the
 * session cap). A page that renders the header calls `preloadHeader()` first
 * thing, so these run alongside the page's own reads instead of after them.
 */
const getHeaderData = cache(async () => {
  const { user, data } = await getSession();
  if (!user) return { user, lang: 'es' as Language, dueCount: 0, streakDays: 0, totalXp: 0, xpLevel: 1 };

  const [profile, counts] = await Promise.all([getProfile(), data.review.headerCounts(countsNow())]);
  return {
    user,
    lang: (profile?.language || 'es') as Language,
    // Due cards, capped by what is left of today's session.
    dueCount: dueInSession(counts),
    streakDays: profile?.streak_days ?? 0,
    totalXp: profile?.total_xp ?? 0,
    xpLevel: profile?.xp_level ?? 1,
  };
});

export function preloadHeader(): void {
  void getHeaderData();
}

export async function Header({ currentPage }: HeaderProps) {
  const { user, lang, dueCount, streakDays, totalXp, xpLevel } = await getHeaderData();
  // Open mode has no login to go back to: signing out would only sign the next page in again.
  const canSignOut = authMode() !== 'open';

  return (
    <ScrollHeader>
      <div className="mx-auto max-w-6xl px-4 sm:px-8 py-4 sm:py-5">
        <div className="flex items-center justify-between relative">
          {/* Logo */}
          <Link href="/" className="flex items-center gap-3 group">
            <div className="w-8 h-8 rounded-sm border border-j-accent flex items-center justify-center j-glow-accent">
              <span className="text-j-accent font-mono text-xs">J</span>
            </div>
            <span className="font-mono text-sm tracking-[0.1em] text-j-text uppercase group-hover:text-j-accent transition-colors">
              Jarre
            </span>
          </Link>

          {/* Navigation */}
          <nav className="hidden md:flex items-center gap-6">
            <Link
              href="/library"
              aria-current={currentPage === 'library' ? 'page' : undefined}
              className={`font-mono text-[11px] tracking-[0.15em] uppercase transition-colors ${
                currentPage === 'library'
                  ? 'text-j-accent'
                  : 'text-j-text-secondary hover:text-j-text'
              }`}
            >
              <span className="text-j-accent">01</span><span className="mx-1 text-j-text-tertiary">.</span>
              {t('nav.library', lang)}
            </Link>

            {user ? (
              <>
                <Link
                  href="/review"
                  aria-current={currentPage === 'review' ? 'page' : undefined}
                  className={`font-mono text-[11px] tracking-[0.15em] uppercase transition-colors flex items-center gap-2 ${
                    currentPage === 'review'
                      ? 'text-j-accent'
                      : 'text-j-text-secondary hover:text-j-text'
                  }`}
                >
                  <span className="text-j-accent">02</span><span className="mx-1 text-j-text-tertiary">.</span>
                  {t('nav.review', lang)}
                  {dueCount > 0 && (
                    <span className="bg-j-accent text-j-text-on-accent text-[9px] font-mono px-1.5 py-0.5 min-w-[18px] text-center">
                      {dueCount > 99 ? '99+' : dueCount}
                    </span>
                  )}
                </Link>
                <Link
                  href="/mi-sistema"
                  aria-current={currentPage === 'mi-sistema' ? 'page' : undefined}
                  className={`font-mono text-[11px] tracking-[0.15em] uppercase transition-colors ${
                    currentPage === 'mi-sistema'
                      ? 'text-j-accent'
                      : 'text-j-text-secondary hover:text-j-text'
                  }`}
                >
                  <span className="text-j-accent">03</span><span className="mx-1 text-j-text-tertiary">.</span>
                  {lang === 'es' ? 'Mi Sistema' : 'My System'}
                </Link>
                {/* Engagement badges */}
                <Link href="/profile" className="flex items-center gap-3 pl-2 border-l border-j-border hover:opacity-80 transition-opacity">
                  {streakDays > 0 && (
                    <div className="flex items-center gap-1">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" className="text-j-warm">
                        <path d="M12 2C12 2 4 8 4 14C4 18.4 7.6 22 12 22C16.4 22 20 18.4 20 14C20 8 12 2 12 2Z" fill="currentColor" opacity="0.9"/>
                      </svg>
                      <span className="font-mono text-[10px] text-j-text">{streakDays}</span>
                    </div>
                  )}
                  <span className="font-mono text-[10px] text-j-text-secondary">
                    {totalXp >= 1000 ? `${(totalXp / 1000).toFixed(1)}k` : totalXp} XP · Nv {xpLevel}
                  </span>
                </Link>
                <ThemeToggle />
                {canSignOut && <LogoutButton label={t('nav.logout', lang)} />}
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className="font-mono text-[11px] tracking-[0.15em] text-j-text-secondary uppercase hover:text-j-text transition-colors"
                >
                  {t('common.login', lang)}
                </Link>
                <Link
                  href="/signup"
                  className="font-mono text-[11px] tracking-[0.15em] bg-j-accent text-j-text-on-accent px-4 py-2 uppercase hover:bg-j-accent-hover transition-colors"
                >
                  {t('common.signup', lang)}
                </Link>
                <ThemeToggle />
              </>
            )}
          </nav>

          {/* Mobile Navigation */}
          {user ? (
            <MobileNav
              links={[
                { href: '/library', label: `01. ${t('nav.library', lang)}`, active: currentPage === 'library' },
                { href: '/review', label: `02. ${t('nav.review', lang)}`, active: currentPage === 'review', badge: dueCount },
                { href: '/mi-sistema', label: `03. ${lang === 'es' ? 'Mi Sistema' : 'My System'}`, active: currentPage === 'mi-sistema' },
                { href: '/profile', label: `04. ${lang === 'es' ? 'Perfil' : 'Profile'}`, active: false },
              ]}
              streakDays={streakDays}
              totalXp={totalXp}
              xpLevel={xpLevel}
              isAuthenticated={!!user}
              logoutLabel={canSignOut ? t('nav.logout', lang) : ''}
            />
          ) : (
            <MobileNav
              links={[
                { href: '/library', label: `01. ${t('nav.library', lang)}`, active: currentPage === 'library' },
                { href: '/login', label: t('common.login', lang), active: false },
                { href: '/signup', label: t('common.signup', lang), active: false },
              ]}
              streakDays={0}
              totalXp={0}
              xpLevel={1}
              isAuthenticated={false}
              logoutLabel=""
            />
          )}
        </div>
      </div>
    </ScrollHeader>
  );
}
