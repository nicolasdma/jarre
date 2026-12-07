'use client';

import { Suspense, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuth } from '@/auth/client';
import type { SignInError } from '@/auth/client';
import { useBrowserLanguage } from '@/lib/use-browser-language';
import { safeRedirectPath } from '@/lib/safe-redirect';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorMessage } from '@/components/error-message';

type Lang = 'es' | 'en';

const AUTH_STRINGS: Record<string, Record<Lang, string>> = {
  welcomeBack: { es: 'Bienvenido de nuevo', en: 'Welcome back' },
  signInSubtitle: { es: 'Inicia sesión para continuar aprendiendo', en: 'Sign in to continue your learning journey' },
  continueWithGoogle: { es: 'Continuar con Google', en: 'Continue with Google' },
  signingIn: { es: 'Iniciando sesión...', en: 'Signing in...' },
  loading: { es: 'Cargando...', en: 'Loading...' },
  not_allowed: { es: 'Esta cuenta no tiene acceso a Jarre.', en: 'This account does not have access to Jarre.' },
  cancelled: { es: 'Se canceló el inicio de sesión.', en: 'The sign-in was cancelled.' },
  expired: { es: 'El inicio de sesión venció. Probá de nuevo.', en: 'The sign-in expired. Try again.' },
  failed: { es: 'No se pudo iniciar sesión. Probá de nuevo.', en: 'Could not sign in. Try again.' },
};

function LoginForm() {
  const searchParams = useSearchParams();
  const redirect = safeRedirectPath(searchParams.get('redirect'));
  const language = useBrowserLanguage();
  const { signInWithGoogle, signedIn, error } = useAuth();

  const s = (key: string) => AUTH_STRINGS[key]?.[language] ?? AUTH_STRINGS[key]?.en ?? key;

  // The proxy sends a signed-in, allowed account away from this page; one that
  // is not allowed stays here with ?error=not_allowed.
  const shownError: SignInError | null = error ?? (searchParams.get('error') === 'not_allowed' ? 'not_allowed' : null);

  // Back from Google the session appears here. A full navigation, so the
  // server renders the next page with the new cookies.
  useEffect(() => {
    if (signedIn && !shownError) window.location.replace(redirect);
  }, [signedIn, shownError, redirect]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-j-bg px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">{s('welcomeBack')}</CardTitle>
          <CardDescription>{signedIn && !shownError ? s('signingIn') : s('signInSubtitle')}</CardDescription>
        </CardHeader>
        <CardContent>
          <button
            type="button"
            onClick={() => signInWithGoogle(redirect)}
            className="flex w-full items-center justify-center gap-3 rounded-md border border-j-border bg-white px-4 py-2.5 text-sm font-medium text-gray-700 shadow-sm transition-colors hover:bg-gray-50"
          >
            <svg width="18" height="18" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615Z" fill="#4285F4"/>
              <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18Z" fill="#34A853"/>
              <path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.997 8.997 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332Z" fill="#FBBC05"/>
              <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58Z" fill="#EA4335"/>
            </svg>
            {s('continueWithGoogle')}
          </button>

          {shownError && (
            <div className="mt-4">
              <ErrorMessage message={s(shownError)} variant="inline" />
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-screen items-center justify-center bg-j-bg">
        <p className="text-j-text-tertiary">{AUTH_STRINGS.loading.es}</p>
      </div>
    }>
      <LoginForm />
    </Suspense>
  );
}
