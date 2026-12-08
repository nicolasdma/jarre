import { authRoutes } from '@/auth/server';

/** Part of login (src/auth): the browser side posts here; the session cookies are set and cleared here. */
export const POST = authRoutes.refresh;
