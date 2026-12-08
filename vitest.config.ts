import { defineConfig } from 'vitest/config';
import path from 'path';

const alias = { '@': path.resolve(__dirname, 'src') };

/**
 * Two projects (plan 5.2.8):
 * - `app`: the code of src/ and scripts/ in Node, as before, plus the guard
 *   tests that read the repository (tests/guards) and the migration's (tests/migrate).
 * - `convex`: the functions of convex/ on convex-test, in the edge runtime
 *   Convex runs them in. No backend, no network.
 */
export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'app',
          include: ['src/**/*.test.ts', 'scripts/**/*.test.ts', 'tests/guards/**/*.test.ts', 'tests/migrate/**/*.test.ts'],
        },
      },
      {
        resolve: { alias },
        test: {
          name: 'convex',
          include: ['tests/convex/**/*.test.ts'],
          environment: 'edge-runtime',
          // Both ship code vitest has to transform: convex-test, and the
          // test helpers of Convex Auth (TypeScript with import.meta.glob).
          server: { deps: { inline: ['convex-test', '@convex-dev/auth'] } },
        },
      },
    ],
  },
});
