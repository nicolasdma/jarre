/**
 * The proxy in both modes (src/lib/auth-mode.ts), with the backend and the
 * session library replaced: who gets a session, when, and that the open-mode
 * secret never leaves the server.
 */
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SECRET = 'open-signin-secret-0123456789abcdef0123456789abcdef';
const OWNER = { id: '11111111-1111-4111-8111-111111111111', email: 'owner@example.com', allowed: true };
const OWNER_TOKENS = { accessToken: 'owner-jwt', refreshToken: 'owner-refresh', refreshTokenExpiresAt: Date.now() + 86_400_000, userId: 'owner-doc' };

const backend = vi.hoisted(() => ({
  /** access token -> the user `auth.sessionUser` answers */
  users: new Map<string, { id: string; email: string; allowed: boolean }>(),
  signIns: [] as { secret: string }[],
  refuse: false,
}));

vi.mock('convex/browser', () => ({
  ConvexHttpClient: class {
    token: string | null = null;
    setAuth(token: string) {
      this.token = token;
    }
    async query() {
      return this.token ? (backend.users.get(this.token) ?? null) : null;
    }
    async mutation(_ref: unknown, args: { secret: string }) {
      backend.signIns.push(args);
      if (backend.refuse || args.secret !== SECRET) throw new Error('forbidden');
      return { status: 'complete', tokens: OWNER_TOKENS };
    }
  },
}));

// The library's proxy without its refresh: the token is whatever cookie the request carries.
vi.mock('@convex-dev/auth/ssr/nextjs', () => ({
  setupConvexAuthNextjs: () => ({
    convexAuthNextjsProxy:
      (handler: (request: NextRequest, ctx: { getToken: () => Promise<string | null> }) => Promise<NextResponse | undefined>) =>
      async (request: NextRequest) =>
        (await handler(request, { getToken: async () => request.cookies.get('__convexAuthJWT')?.value ?? null })) ?? NextResponse.next(),
  }),
}));

async function run(method: string, path: string, init: { cookie?: string; headers?: Record<string, string> } = {}) {
  const { proxy } = await import('../proxy');
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set('cookie', init.cookie);
  return proxy(new NextRequest(`https://jarre.example${path}`, { method, headers }));
}

const sessionCookies = (response: NextResponse) => response.cookies.getAll().filter((c) => c.name.startsWith('__convexAuth'));
const passedThrough = (response: NextResponse) => response.headers.get('x-middleware-next') === '1';

beforeEach(() => {
  backend.users.clear();
  backend.users.set(OWNER_TOKENS.accessToken, OWNER);
  backend.signIns.length = 0;
  backend.refuse = false;
  vi.stubEnv('NEXT_PUBLIC_CONVEX_URL', 'http://127.0.0.1:3999');
  vi.stubEnv('JARRE_OPEN_SIGNIN_SECRET', SECRET);
  vi.stubEnv('JARRE_AUTH_MODE', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('open mode (the default)', () => {
  it('a page asked for with no session gets the owner session, in that same request', async () => {
    const response = await run('GET', '/library');
    expect(backend.signIns).toEqual([{ secret: SECRET }]);
    expect(passedThrough(response)).toBe(true);
    const cookies = sessionCookies(response);
    expect(cookies.map((c) => [c.name, c.value]).sort()).toEqual([
      ['__convexAuthJWT', OWNER_TOKENS.accessToken],
      ['__convexAuthRefreshToken', OWNER_TOKENS.refreshToken],
    ]);
    for (const cookie of cookies) expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });
  });

  it('the secret is in no header and no cookie of the response', async () => {
    const response = await run('GET', '/library');
    const sent = [...response.headers.entries()].flat().join('\n') + (await response.text());
    expect(sent).not.toContain(SECRET);
  });

  it('/login and /signup go home: there is no login screen', async () => {
    for (const path of ['/login', '/signup', '/login?redirect=/review']) {
      const response = await run('GET', path);
      expect(response.status).toBe(307);
      expect(new URL(response.headers.get('location')!).pathname).toBe('/');
      expect(sessionCookies(response)).toHaveLength(2);
    }
  });

  it('a request that already has a session opens nothing', async () => {
    const response = await run('GET', '/library', { cookie: `__convexAuthJWT=${OWNER_TOKENS.accessToken}` });
    expect(backend.signIns).toEqual([]);
    expect(passedThrough(response)).toBe(true);
    expect(sessionCookies(response)).toEqual([]);
  });

  it('writes, API calls and prefetches open nothing', async () => {
    await run('POST', '/library');
    await run('GET', '/api/review/due');
    await run('POST', '/api/review/submit');
    await run('GET', '/library', { headers: { 'next-router-prefetch': '1' } });
    expect(backend.signIns).toEqual([]);
  });

  it('when the backend refuses, the page is a 503, not a redirect to a login that is not there', async () => {
    backend.refuse = true;
    const response = await run('GET', '/library');
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(sessionCookies(response)).toEqual([]);
  });

  it('with no secret on this server the backend is not even asked', async () => {
    vi.stubEnv('JARRE_OPEN_SIGNIN_SECRET', '');
    const response = await run('GET', '/library');
    expect(backend.signIns).toEqual([]);
    expect(response.status).toBe(503);
  });
});

describe('google mode', () => {
  beforeEach(() => vi.stubEnv('JARRE_AUTH_MODE', 'google'));

  it('never opens a session by itself', async () => {
    const page = await run('GET', '/library');
    expect(passedThrough(page)).toBe(true);
    const login = await run('GET', '/login');
    expect(passedThrough(login)).toBe(true);
    const guarded = await run('GET', '/evaluate/x');
    expect(new URL(guarded.headers.get('location')!).pathname).toBe('/login');
    expect(backend.signIns).toEqual([]);
  });

  it('a signed-in account still leaves /login for home', async () => {
    const response = await run('GET', '/login', { cookie: `__convexAuthJWT=${OWNER_TOKENS.accessToken}` });
    expect(new URL(response.headers.get('location')!).pathname).toBe('/');
  });
});
