import { NextResponse, type NextRequest } from 'next/server';
import { authProxy } from '@/auth/server';
import { signupOpen } from '@/lib/api/allow-list';

// Voice writes that prove themselves with their own write token, not the session.
const PASSTHROUGH_PATHS = new Set([
  '/api/voice/session/transcript',
  '/api/voice/session/end',
  '/api/voice/session/event',
]);

const AUTH_PATHS = ['/login', '/signup', '/forgot-password', '/reset-password', '/auth/'];
const PROTECTED_PATHS = ['/evaluate'];

function redirectTo(request: NextRequest, pathname: string, search = ''): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  url.search = search;
  return NextResponse.redirect(url);
}

// Renews the session's token when it is about to end, then applies the redirects.
const withSession = authProxy((request, session) => {
  const path = request.nextUrl.pathname;
  const user = session.user;

  if (path.startsWith('/signup') && !signupOpen()) {
    return redirectTo(request, '/login');
  }

  // Login is Google only: there is no password to recover.
  if (path.startsWith('/forgot-password') || path.startsWith('/reset-password')) {
    return redirectTo(request, '/login');
  }

  // Signed in but not on the allow-list (allow-list.ts): every page but the
  // auth ones sends them to /login. API routes answer 403 in withAuth.
  const isAuthPath = AUTH_PATHS.some((p) => path.startsWith(p));
  if (user && !session.allowed) {
    if (isAuthPath || path.startsWith('/api/')) return undefined;
    return redirectTo(request, '/login', '?error=not_allowed');
  }

  // Protected routes - redirect to login if not authenticated
  if (!user && PROTECTED_PATHS.some((p) => path.startsWith(p))) {
    return redirectTo(request, '/login', `?redirect=${encodeURIComponent(path)}`);
  }

  // Redirect logged-in users away from login and sign-up
  if (user && (path.startsWith('/login') || path.startsWith('/signup'))) {
    return redirectTo(request, '/', request.nextUrl.search);
  }

  return undefined;
});

export async function proxy(request: NextRequest) {
  if (PASSTHROUGH_PATHS.has(request.nextUrl.pathname)) {
    return NextResponse.next({ request });
  }
  return withSession(request);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
