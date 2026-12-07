/**
 * Components and the typed environment of the deployment.
 *
 * Login is Convex Auth v2 with Google only (plan 2.3): the core component
 * keeps sessions, the Google component keeps the OAuth accounts and serves the
 * callback at `<CONVEX_SITE_URL>/oauth/google/callback`.
 */

import { defineApp } from 'convex/server';
import { v } from 'convex/values';
import auth from '@convex-dev/auth/convex.config.js';
import authGoogle from '@convex-dev/auth/components/google/convex.config.js';

const app = defineApp({
  env: {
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
