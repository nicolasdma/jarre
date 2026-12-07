/**
 * Compile bridge for the parallel fronts (plan 5.1), deleted at integration.
 *
 * The lesson and curriculum readers take `data: DataAccess`. Some of their
 * callers belong to fronts that convert them in their own branches:
 * src/app/learn/[resourceId]/page.tsx (front D), src/app/resource/[resourceId]/page.tsx
 * (front G), src/app/api/feed/sign-audio and scripts/audit-curriculum.ts,
 * scripts/export-curriculum-template.ts (front B). Until those land they still
 * pass their Supabase client; accepting its type keeps the repository
 * compiling, and refusing it at run time makes such a caller fail with
 * "ruta sin migrar", the same as every unconverted route. No Supabase code
 * runs here.
 */

import type { DataAccess } from '@/data';
import { UnmigratedRouteError, type UnmigratedSupabase } from '@/auth/unmigrated';

/** What the readers accept while their callers are converted: data, or an unconverted caller's client. */
export type DataSource = DataAccess | UnmigratedSupabase;

/** The caller's data; an unconverted caller (it passed a Supabase client) fails "ruta sin migrar". */
export function dataFrom(source: DataSource): DataAccess {
  if (typeof source === 'object' && source !== null && 'content' in source && 'translations' in source) {
    return source as DataAccess;
  }
  throw new UnmigratedRouteError('from');
}
