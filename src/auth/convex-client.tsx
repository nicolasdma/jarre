'use client';

/**
 * Login in the browser, with Convex Auth: Google only (plan 2.3).
 * Components import `useAuth` from ./client.
 */

import { useSignInWithGoogle, useOauth } from '@convex-dev/auth/methods/google/react';
import { useAuthActions } from '@convex-dev/auth/react';
import { useConvexAuth } from 'convex/react';
import { useCallback, useState } from 'react';
import { api } from '../../convex/_generated/api';
import type { AuthActions, SignInError } from './port';

type FlowError = NonNullable<ReturnType<typeof useOauth>['flowError']>;

function wordFlowError(flowError: FlowError): SignInError {
  if (flowError.error === 'ACCESS_DENIED') return 'cancelled';
  if (flowError.error === 'EXPIRED' || flowError.error === 'INVALID_FLOW') return 'expired';
  // The backend turned the account down (convex/users.ts): its reason travels in the cause.
  const cause = 'cause' in flowError ? flowError.cause : undefined;
  const text = JSON.stringify((cause as { data?: unknown } | undefined)?.data ?? '') + String(cause ?? '');
  return /not_allowed|email_not_verified|forbidden/.test(text) ? 'not_allowed' : 'failed';
}

export function useAuth(): AuthActions {
  const { signIn } = useSignInWithGoogle(api.auth);
  const { flowError } = useOauth();
  const { signOut } = useAuthActions();
  const { isAuthenticated } = useConvexAuth();
  const [startError, setStartError] = useState<SignInError | null>(null);

  const signInWithGoogle = useCallback(
    async (redirectPath: string) => {
      setStartError(null);
      const back = new URL('/login', window.location.origin);
      if (redirectPath && redirectPath !== '/') back.searchParams.set('redirect', redirectPath);
      try {
        const result = await signIn({ redirectTo: back.toString() });
        if (result.status === 'error') setStartError('failed');
      } catch {
        setStartError('failed');
      }
    },
    [signIn],
  );

  return {
    signInWithGoogle,
    signOut,
    signedIn: isAuthenticated,
    error: flowError ? wordFlowError(flowError) : startError,
  };
}
