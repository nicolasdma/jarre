import { describe, expect, it, vi } from 'vitest';
import { authMode, parseAuthMode } from '@/lib/auth-mode';
import { openOwnerSession, opensSession, type SessionTokens } from '../open-mode';

const SECRET = 'open-signin-secret-0123456789abcdef0123456789abcdef';
const TOKENS: SessionTokens = { accessToken: 'jwt', refreshToken: 'refresh', refreshTokenExpiresAt: 1, userId: 'owner-doc' };

const request = (method: string, pathname: string, headers: Record<string, string> = {}) => ({
  method,
  pathname,
  headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
});

describe('JARRE_AUTH_MODE', () => {
  it('is open by default and google only when it says so', () => {
    expect(parseAuthMode(undefined)).toBe('open');
    expect(parseAuthMode('')).toBe('open');
    expect(parseAuthMode(' Open ')).toBe('open');
    expect(parseAuthMode('google')).toBe('google');
  });

  it('a value it does not know closes the app, it never opens it', () => {
    expect(parseAuthMode('opne')).toBe('google');
    expect(parseAuthMode('1')).toBe('google');
  });

  it('reads this process', () => {
    vi.stubEnv('JARRE_AUTH_MODE', 'google');
    expect(authMode()).toBe('google');
    vi.stubEnv('JARRE_AUTH_MODE', '');
    expect(authMode()).toBe('open');
    vi.unstubAllEnvs();
  });
});

describe('opensSession', () => {
  it('a page being opened does', () => {
    expect(opensSession(request('GET', '/'))).toBe(true);
    expect(opensSession(request('GET', '/learn/mural'))).toBe(true);
    expect(opensSession(request('HEAD', '/library'))).toBe(true);
    expect(opensSession(request('GET', '/login'))).toBe(true);
  });

  it('a write never does: another site could post as the owner', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(opensSession(request(method, '/library'))).toBe(false);
    }
  });

  it('API calls, the session routes and Next files do not', () => {
    expect(opensSession(request('GET', '/api/review/due'))).toBe(false);
    expect(opensSession(request('GET', '/auth/refresh'))).toBe(false);
    expect(opensSession(request('GET', '/_next/data/x.json'))).toBe(false);
  });

  it('a prefetch does not', () => {
    expect(opensSession(request('GET', '/library', { 'next-router-prefetch': '1' }))).toBe(false);
    expect(opensSession(request('GET', '/library', { purpose: 'prefetch' }))).toBe(false);
    expect(opensSession(request('GET', '/library', { 'sec-purpose': 'prefetch;prerender' }))).toBe(false);
  });
});

describe('openOwnerSession', () => {
  it('presents the secret and returns the tokens', async () => {
    const signIn = vi.fn(async () => ({ tokens: TOKENS }));
    expect(await openOwnerSession({ secret: SECRET, signIn })).toEqual(TOKENS);
    expect(signIn).toHaveBeenCalledWith(SECRET);
  });

  it('with no secret on the server, or a short one, it does not call the backend', async () => {
    const signIn = vi.fn(async () => ({ tokens: TOKENS }));
    const log = vi.fn();
    expect(await openOwnerSession({ secret: undefined, signIn, log })).toBeNull();
    expect(await openOwnerSession({ secret: '', signIn, log })).toBeNull();
    expect(await openOwnerSession({ secret: 'short', signIn, log })).toBeNull();
    expect(signIn).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(3);
  });

  it('a refusal is null, and the log never carries the secret', async () => {
    const log = vi.fn();
    const signIn = vi.fn(async () => {
      throw new Error(`forbidden (called with ${SECRET})`);
    });
    expect(await openOwnerSession({ secret: SECRET, signIn, log })).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toContain('forbidden');
    expect(log.mock.calls[0][0]).not.toContain(SECRET);
  });
});
