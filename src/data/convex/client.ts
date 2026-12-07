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

/** Run service functions. Only the server and the scripts hold the key. */
export function asService(transport?: Transport, key: () => string = serviceKey): ServiceCaller {
  const t = transportOrDefault(transport);
  const withKey = (args: object) => ({ ...args, service_key: key() });
  return {
    query: (ref, args) => run(() => t.query(ref, withKey(args), null)) as never,
    mutation: (ref, args) => run(() => t.mutation(ref, withKey(args), null)) as never,
    action: (ref, args) => run(() => t.action(ref, withKey(args), null)) as never,
  };
}
