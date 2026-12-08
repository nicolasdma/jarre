/**
 * Logout, last (file name sorts after the flows) and on a fresh session of its
 * own (minted like auth.setup.ts does), so signing out never touches the
 * session the other flows saved.
 */
import { e2eAuthMode, loadE2eEnv } from '../lib/env.mjs';
import { mintSession, sessionCookies } from '../lib/convex.mjs';
import { expect, expectNoBrokenSteps, test } from './harness';

test.use({ storageState: { cookies: [], origins: [] } });

test('logout', async ({ page, walk }) => {
  // Open mode has no login to go back to and shows no sign-out (auth.setup.ts covers it).
  test.skip(e2eAuthMode() === 'open', 'google mode only: E2E_AUTH_MODE=google npm run e2e:local');
  const env = loadE2eEnv();
  await walk.step('logout: fresh session', async () => {
    await page.context().addCookies(sessionCookies(mintSession(env.E2E_PROFILE_DOC_ID)));
    await page.goto('/library');
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30_000 });
  });
  await walk.step('logout: SALIR', async () => {
    const salir = page
      .getByRole('button', { name: /^(salir|cerrar sesión|log ?out)$/i })
      .or(page.getByText(/^salir$/i))
      .filter({ visible: true })
      .first();
    // Phone: the header folds into a menu. Give the page its first paint before deciding which one this is.
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    if (!(await salir.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true, () => false))) await walk.tap(page.getByRole('button', { name: /toggle menu|menú/i }).filter({ visible: true }).first(), 'menu');
    await walk.tap(salir, 'salir');
    // Logout sends the user to "/", which redirects to /library: the sign that it worked is the session cookie gone.
    await expect
      .poll(async () => (await page.context().cookies()).some((c) => c.name === '__convexAuthJWT' && c.value !== ''), { timeout: 15_000 })
      .toBe(false);
  });
  await walk.step('logout: protected page after logout', async () => {
    await page.goto('/review');
    await expect(page).toHaveURL(/\/login/, { timeout: 15_000 });
  });
  expectNoBrokenSteps(walk);
});
