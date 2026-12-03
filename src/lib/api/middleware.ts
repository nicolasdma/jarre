/**
 * Jarre - API Route Middleware
 *
 * `withAuth` wraps route handlers to eliminate auth + error boilerplate.
 * Every authenticated route becomes a single function that receives
 * the authenticated supabase client and user.
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { ApiError, errorResponse } from './errors';
import { verifiedUser, type SessionUser } from '@/lib/supabase/verified-user';
import { isAllowedUser } from './allow-list';

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

export interface ByokKeys {
  deepseek?: string;
  gemini?: string;
}

interface AuthContext<P = undefined> {
  supabase: SupabaseClient;
  user: SessionUser;
  params: P;
  byokKeys: ByokKeys;
}

/**
 * Wraps an API route handler with auth verification + error handling.
 *
 * Usage (no route params):
 *   export const POST = withAuth(async (request, { supabase, user }) => { ... });
 *
 * Usage (with route params):
 *   export const GET = withAuth<{ id: string }>(async (request, { supabase, user, params }) => { ... });
 */
export function withAuth<P extends Record<string, string> = Record<string, string>>(
  handler: (request: Request, ctx: AuthContext<P>) => Promise<NextResponse>,
) {
  return async (
    request: Request,
    routeContext?: { params: Promise<P> },
  ): Promise<NextResponse> => {
    try {
      const supabase = await createClient();
      const user = await verifiedUser(supabase);

      if (!user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }

      // A session is not enough: every route behind withAuth either spends the
      // owner's API keys or reads study data (allow-list.ts).
      if (!isAllowedUser(user.id)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }

      const params = routeContext?.params
        ? await routeContext.params
        : ({} as P);

      const byokKeys: ByokKeys = {
        deepseek: request.headers.get('X-DeepSeek-Key') || undefined,
        gemini: request.headers.get('X-Gemini-Key') || undefined,
      };

      return await handler(request, { supabase, user, params, byokKeys });
    } catch (error) {
      if (error instanceof ApiError) {
        return errorResponse(error);
      }
      console.error(`[API] Unexpected error:`, error);
      return errorResponse(error);
    }
  };
}
