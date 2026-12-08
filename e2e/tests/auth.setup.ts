/**
 * The sign-in check, before the flows: a session of the local test user opens
 * a protected page. Each flow then gets a session
 * of its own (the `storageState` fixture of harness.ts).
 *
 * TEST ONLY: there is no Google here. The session is minted on the LOCAL
 * backend with the admin-only mutation a finished Google sign-in ends in
 * (`mintSession`, e2e/lib/convex.mjs), and its two cookies are put in the
 * browser exactly as the app's /auth/signin route writes them. The app has no
 * route that reaches that mutation; in production it would need the deploy key.
 */
import { e2eAuthMode, loadE2eEnv } from '../lib/env.mjs';
import { mintSession, sessionCookies } from '../lib/convex.mjs';
import { expect, expectNoBrokenSteps, test } from './harness';

test.use({ storageState: { cookies: [], origins: [] } });

test('login', async ({ page, walk }) => {
  const env = loadE2eEnv();
  await walk.step('sign in (test session)', async () => {
    await page.context().addCookies(sessionCookies(mintSession(env.E2E_PROFILE_DOC_ID)));
    await page.goto('/library');
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30_000 });
  });
  expectNoBrokenSteps(walk);
});

/**
 * Open mode, the app's default (src/lib/auth-mode.ts): a browser with no
 * session opens a page and is the owner (here the test user), with no login
 * screen. Nothing is minted by the harness: the app server opens the session.
 */
test('open mode: no session lands signed in as the owner', async ({ page, walk }) => {
  test.skip(e2eAuthMode() !== 'open', 'open mode only');
  const env = loadE2eEnv();
  await walk.step('open mode: first page with no session', async () => {
    expect(await page.context().cookies()).toEqual([]);
    const response = await page.goto('/profile');
    // Served at once: no trip through /login, no second request.
    expect(response?.status()).toBe(200);
    expect(response?.request().redirectedFrom()).toBeNull();
    expect(new URL(page.url()).pathname).toBe('/profile');
    // The profile page shows the email in more than one place.
    await expect(page.getByText(env.E2E_USER_EMAIL, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  });
  await walk.step('open mode: the session is two httpOnly cookies, and the secret is nowhere in the page', async () => {
    const cookies = (await page.context().cookies()).filter((c) => c.name.startsWith('__convexAuth'));
    expect(cookies.map((c) => c.name).sort()).toEqual(['__convexAuthJWT', '__convexAuthRefreshToken']);
    for (const cookie of cookies) expect(cookie.httpOnly).toBe(true);
    expect(await page.content()).not.toContain(env.JARRE_OPEN_SIGNIN_SECRET);
    // The session works for the API the pages call.
    // (Asked from the page: Playwright's own request context does not send a Secure cookie over http.)
    expect(await page.evaluate(async () => (await fetch('/api/review/due')).status)).toBe(200);
  });
  await walk.step('open mode: /login goes home and nothing offers to sign out', async () => {
    await page.goto('/login');
    await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
    await expect(page.getByRole('button', { name: /^(salir|cerrar sesión|log ?out)$/i })).toHaveCount(0);
  });
  expectNoBrokenSteps(walk);
});
