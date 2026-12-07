/**
 * The two callers of Convex (plan 3.2): `asUser(token)` runs functions as the
 * signed-in user, `asService()` as the server itself, presenting
 * JARRE_SERVICE_KEY. Nothing else in src/ calls Convex.
 *
 * The transport is injectable so the adapters can be tested against the real
 * functions on convex-test (tests/convex/account-adapter.test.ts).
 *
 * Shared file: closed in phase 0 (plan 5.1).
 */

import { ConvexHttpClient } from 'convex/browser';
import type { FunctionArgs, FunctionReference, FunctionReturnType } from 'convex/server';
import { DataError, type DataErrorCode } from '../errors';

type Kind = 'query' | 'mutation' | 'action';
type Ref<K extends Kind> = FunctionReference<K, 'public'>;
type WithoutKey<A> = Omit<A, 'service_key'>;

/** Runs one function. `token` is the user's access token, or null for none. */
export interface Transport {
  query(ref: Ref<'query'>, args: Record<string, unknown>, token: string | null): Promise<unknown>;
  mutation(ref: Ref<'mutation'>, args: Record<string, unknown>, token: string | null): Promise<unknown>;
  action(ref: Ref<'action'>, args: Record<string, unknown>, token: string | null): Promise<unknown>;
}

/** Calls functions built with userQuery and userMutation. */
export interface UserCaller {
  query<F extends Ref<'query'>>(ref: F, args: FunctionArgs<F>): Promise<FunctionReturnType<F>>;
  mutation<F extends Ref<'mutation'>>(ref: F, args: FunctionArgs<F>): Promise<FunctionReturnType<F>>;
}

/** Calls functions built with serviceQuery, serviceMutation and serviceAction. The key is added here. */
export interface ServiceCaller {
  query<F extends Ref<'query'>>(ref: F, args: WithoutKey<FunctionArgs<F>>): Promise<FunctionReturnType<F>>;
  mutation<F extends Ref<'mutation'>>(ref: F, args: WithoutKey<FunctionArgs<F>>): Promise<FunctionReturnType<F>>;
  action<F extends Ref<'action'>>(ref: F, args: WithoutKey<FunctionArgs<F>>): Promise<FunctionReturnType<F>>;
}

/** What every domain adapter receives. */
export interface AdapterContext {
  user: UserCaller;
  service: ServiceCaller;
}

export function convexUrl(): string {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL ?? process.env.CONVEX_URL;
  if (!url) throw new Error('NEXT_PUBLIC_CONVEX_URL is not set (.env.example)');
  return url;
}

function serviceKey(): string {
  const key = process.env.JARRE_SERVICE_KEY;
  if (!key) throw new Error('JARRE_SERVICE_KEY is not set (.env.example)');
  return key;
}

const CODES: readonly DataErrorCode[] = ['unauthenticated', 'forbidden', 'not_found', 'invalid'];

/** The error a function threw on purpose becomes a DataError with its code; the rest pass as they are. */
function toDataError(error: unknown): unknown {
  const raw = (error as { data?: unknown } | null)?.data;
  if (raw === undefined) return error;
  let data: unknown = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      return error;
    }
  }
  const { code, message } = (data ?? {}) as { code?: unknown; message?: unknown };
  if (typeof code !== 'string' || !CODES.includes(code as DataErrorCode)) return error;
  return new DataError(code as DataErrorCode, typeof message === 'string' ? message : code, { cause: error });
}

async function run<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw toDataError(error);
  }
}

/** The real transport: one HTTP request per call. */
export function httpTransport(url: () => string = convexUrl): Transport {
  const client = (token: string | null) => {
    const http = new ConvexHttpClient(url());
    if (token) http.setAuth(token);
    return http;
  };
  return {
    query: (ref, args, token) => client(token).query(ref, args),
    mutation: (ref, args, token) => client(token).mutation(ref, args),
    action: (ref, args, token) => client(token).action(ref, args),
  };
}

let defaultTransport: Transport | undefined;
function transportOrDefault(transport?: Transport): Transport {
  return transport ?? (defaultTransport ??= httpTransport());
}

/** Run functions as the user this access token belongs to (null: nobody, every call fails `unauthenticated`). */
export function asUser(token: string | null, transport?: Transport): UserCaller {
  const t = transportOrDefault(transport);
  return {
    query: (ref, args) => run(() => t.query(ref, args, token)) as never,
    mutation: (ref, args) => run(() => t.mutation(ref, args, token)) as never,
  };
}

const REDACTED = '[redacted]';

/** Whether the secret appears anywhere in the error: message, stack, `data`, or down the `cause` chain. */
function mentions(error: unknown, secret: string, depth = 0): boolean {
  if (depth > 5 || error === null || error === undefined) return false;
  if (typeof error === 'string') return error.includes(secret);
  if (typeof error !== 'object') return false;
  const e = error as { message?: unknown; stack?: unknown; data?: unknown; cause?: unknown };
  for (const part of [e.message, e.stack]) if (typeof part === 'string' && part.includes(secret)) return true;
  if (e.data !== undefined) {
    let text: string | undefined;
    try {
      text = typeof e.data === 'string' ? e.data : JSON.stringify(e.data);
    } catch {
      text = undefined;
    }
    if (text?.includes(secret)) return true;
  }
  return mentions(e.cause, secret, depth + 1);
}

/**
 * The error of a service call with the service key taken out. The key travels
 * as an argument (convex/lib/functions.ts), and an argument validation error
 * prints the arguments it got: that message must never reach a log or a
 * response. An error that names the key anywhere is replaced by one with the
 * same name, code and message, the key cut out, and no `cause` (the cause is
 * the original error, which still has it).
 */
export function redactServiceKey(error: unknown, secret: string): unknown {
  if (!secret || !mentions(error, secret)) return error;
  const scrub = (text: string) => text.split(secret).join(REDACTED);
  if (!(error instanceof Error)) return new Error(typeof error === 'string' ? scrub(error) : 'service call failed');
  const clean = error instanceof DataError ? new DataError(error.code, scrub(error.message)) : new Error(scrub(error.message));
  clean.name = error.name;
  clean.stack = typeof error.stack === 'string' ? scrub(error.stack) : clean.stack;
  return clean;
}

/** Run service functions. Only the server and the scripts hold the key, and no error carries it out. */
export function asService(transport?: Transport, key: () => string = serviceKey): ServiceCaller {
  const t = transportOrDefault(transport);
  const withKey = (args: object) => ({ ...args, service_key: key() });
  const call = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await run(fn);
    } catch (error) {
      let secret = '';
      try {
        secret = key();
      } catch {
        // No key: the call failed before sending one, so there is nothing to cut.
      }
      throw redactServiceKey(error, secret);
    }
  };
  return {
    query: (ref, args) => call(() => t.query(ref, withKey(args), null)) as never,
    mutation: (ref, args) => call(() => t.mutation(ref, withKey(args), null)) as never,
    action: (ref, args) => call(() => t.action(ref, withKey(args), null)) as never,
  };
}
