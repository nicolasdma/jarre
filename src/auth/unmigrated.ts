/**
 * The `supabase` that withAuth and getSession still hand out while the fronts
 * convert each route (plan 5.1): it has the type of the old client, so every
 * file compiles untouched, and it throws on first use, so a route that was not
 * converted fails with a clear message instead of reading an empty database.
 *
 * `node scripts/migrate/progress.mjs` counts what is left. Deleted at the cleanup.
 */

import type { createClient } from '@/lib/supabase/server';

export type UnmigratedSupabase = Awaited<ReturnType<typeof createClient>>;

export class UnmigratedRouteError extends Error {
  constructor(property: string) {
    super(`Ruta sin migrar: usa supabase.${property}. Tiene que leer de ctx.data (src/data).`);
    this.name = 'UnmigratedRouteError';
  }
}

export function unmigratedSupabase(): UnmigratedSupabase {
  return new Proxy({} as UnmigratedSupabase, {
    get(_target, key) {
      // Not a promise: `await` and Promise.all probe `then`.
      if (key === 'then' || typeof key === 'symbol') return undefined;
      throw new UnmigratedRouteError(String(key));
    },
  });
}
