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
import { loadE2eEnv } from '../lib/env.mjs';
import { mintSession, sessionCookies } from '../lib/convex.mjs';
import { expectNoBrokenSteps, test } from './harness';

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
