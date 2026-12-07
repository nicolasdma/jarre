import { NextResponse } from 'next/server';

/**
 * The return address of the old login. Google now returns to the backend and
 * then to /login (src/auth); a link that still points here goes to /login.
 */
export function GET(request: Request) {
  return NextResponse.redirect(new URL('/login', request.url));
}
