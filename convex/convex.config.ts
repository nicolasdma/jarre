/**
 * Components and the typed environment of the deployment.
 *
 * Login is Convex Auth v2 (plan 2.3): the core component keeps sessions, the
 * Google component keeps the OAuth accounts and serves the callback at
 * `<CONVEX_SITE_URL>/oauth/google/callback`. Google stays mounted in open mode
 * (JARRE_AUTH_MODE, src/lib/auth-mode.ts) so that going back to login is a
 * flag, not a deploy; its real credentials are only needed in google mode.
 */

import { defineApp } from 'convex/server';
import { v } from 'convex/values';
import auth from '@convex-dev/auth/convex.config.js';
import authGoogle from '@convex-dev/auth/components/google/convex.config.js';

const app = defineApp({
  env: {
    // `open` (default) or `google`: how a session appears (src/lib/auth-mode.ts).
    JARRE_AUTH_MODE: v.optional(v.string()),
    // Open mode: the secret the Next server presents to `auth.signInAsOwner` (at least 32 characters)
    // and the id of the profile it signs in as. Unset, open mode opens nothing.
    JARRE_OPEN_SIGNIN_SECRET: v.optional(v.string()),
    JARRE_OWNER_ID: v.optional(v.string()),
    // The OAuth client, used in google mode only. Convex refuses to bind a component's required
    // variable to an optional one of the app ("Component authGoogle env var "CLIENT_ID" is required,
    // but parent env var AUTH_GOOGLE_CLIENT_ID is optional", convex 1.51), so they must exist in open
    // mode too: any placeholder does (scripts/cutover.mjs sets `unused-in-open-mode` when they are
    // missing), and nothing reads them until someone signs in with Google.
    AUTH_GOOGLE_CLIENT_ID: v.string(),
    AUTH_GOOGLE_CLIENT_SECRET: v.string(),
    // The origin of the Next app; sign-in may only return there. Required on a cloud deployment
    // (convex/auth.ts refuses to load without it); a local backend defaults to http://localhost:3000.
    SITE_URL: v.optional(v.string()),
    // The secret the Next server and the scripts present to service functions (convex/lib/functions.ts).
    JARRE_SERVICE_KEY: v.string(),
    // Same meaning as in src/lib/api/allow-list.ts: ids, empty for the default list, `*` for any.
    ALLOWED_USER_IDS: v.optional(v.string()),
    // `1` lets a Google account with no profile create one (a self-hosted copy).
    JARRE_ALLOW_SIGNUP: v.optional(v.string()),
  },
});

app.use(auth);

app.use(authGoogle, {
  httpPrefix: '/oauth/google',
  env: {
    CLIENT_ID: app.env.AUTH_GOOGLE_CLIENT_ID,
    CLIENT_SECRET: app.env.AUTH_GOOGLE_CLIENT_SECRET,
  },
});

export default app;
