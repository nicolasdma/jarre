import { convexAuthProvider } from '@convex-dev/auth/server';

/** Convex verifies the sessions' tokens against this deployment's own keys. */
const authConfig = {
  providers: [convexAuthProvider()],
};

export default authConfig;
