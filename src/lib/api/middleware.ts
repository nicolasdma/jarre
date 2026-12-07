/**
 * Jarre - API Route Middleware
 *
 * `withAuth` wraps route handlers to eliminate auth + error boilerplate.
 * Every authenticated route becomes a single function that receives the
 * signed-in user and its data (`ctx.data`, src/data).
 *
 * `ctx.supabase` is still in the type while the fronts convert each route
 * (plan 5.1): it throws "ruta sin migrar" on use.
 *
 * Shared file: closed in phase 0 (plan 5.1).
 */

import { NextResponse } from 'next/server';
import { getSession } from '@/auth/session';
import type { SessionUser } from '@/auth/port';
import type { UnmigratedSupabase } from '@/auth/unmigrated';
import type { DataAccess } from '@/data';
import { ApiError, errorResponse } from './errors';

export interface ByokKeys {
  deepseek?: string;
  gemini?: string;
}

export interface AuthContext<P = undefined> {
  /** Everything the route reads or writes, bound to the signed-in user. */
  data: DataAccess;
  /** Throws on use: a route that still reads it has not been converted. */
  supabase: UnmigratedSupabase;
  user: SessionUser;
  params: P;
  byokKeys: ByokKeys;
}

/**
 * Wraps an API route handler with auth verification + error handling.
 *
 * Usage (no route params):
 *   export const POST = withAuth(async (request, { data, user }) => { ... });
 *
 * Usage (with route params):
 *   export const GET = withAuth<{ id: string }>(async (request, { data, user, params }) => { ... });
 */
export function withAuth<P extends Record<string, string> = Record<string, string>>(
  handler: (request: Request, ctx: AuthContext<P>) => Promise<NextResponse>,
) {
  return async (
    request: Request,
    routeContext?: { params: Promise<P> },
  ): Promise<NextResponse> => {
    try {
      const { user, forbidden, data, supabase } = await getSession();

      // A session is not enough: every route behind withAuth either spends the
      // owner's API keys or reads study data (allow-list.ts).
      if (forbidden) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }

      if (!user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }

      const params = routeContext?.params
        ? await routeContext.params
        : ({} as P);

      const byokKeys: ByokKeys = {
        deepseek: request.headers.get('X-DeepSeek-Key') || undefined,
        gemini: request.headers.get('X-Gemini-Key') || undefined,
      };

      return await handler(request, { data, supabase, user, params, byokKeys });
    } catch (error) {
      if (error instanceof ApiError) {
        return errorResponse(error);
      }
      console.error(`[API] Unexpected error:`, error);
      return errorResponse(error);
    }
  };
}
