/**
 * The service key travels as an argument (convex/lib/functions.ts). An
 * argument validation error prints the arguments it got, so a service call's
 * error must reach the route (and its logs and responses) without the key.
 */

import { describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { asService, redactServiceKey, type Transport } from '../../src/data/convex/client';
import { DataError, isDataError } from '../../src/data/errors';
import { harness, SERVICE_KEY } from './harness';

const key = () => SERVICE_KEY;

function throwing(error: unknown): Transport {
  const fail = async () => {
    throw error;
  };
  return { query: fail, mutation: fail, action: fail };
}

describe('service calls never carry the key out in an error', () => {
  it('cuts the key out of an argument validation error, message and stack, and drops the cause', async () => {
    const original = new Error(`ArgumentValidationError: Object contains extra field \`x\`.\n\nObject: {service_key: "${SERVICE_KEY}", x: 1}`);
    original.stack = `${original.message}\n    at somewhere`;
    const caught = (await asService(throwing(original), key)
      .query(api.content.coreCurriculumForService, { track: 'ai' })
      .catch((e) => e)) as Error;
    expect(caught.message).toContain('[redacted]');
    expect(caught.message).not.toContain(SERVICE_KEY);
    expect(caught.stack ?? '').not.toContain(SERVICE_KEY);
    expect(caught.cause).toBeUndefined();
    expect(JSON.stringify({ message: caught.message, stack: caught.stack })).not.toContain(SERVICE_KEY);
  });

  it('keeps the code of a DataError and finds the key down the cause chain', () => {
    const deep = new DataError('invalid', 'bad', { cause: new Error('wrapped', { cause: { data: { service_key: SERVICE_KEY } } }) });
    const clean = redactServiceKey(deep, SERVICE_KEY);
    expect(isDataError(clean, 'invalid')).toBe(true);
    expect((clean as Error).cause).toBeUndefined();
  });

  it('leaves an error that does not name the key as it is', () => {
    const error = new DataError('not_found', 'resources x');
    expect(redactServiceKey(error, SERVICE_KEY)).toBe(error);
  });

  it('a real argument validation error from the function comes out without the key', async () => {
    const h = await harness();
    const transport: Transport = {
      query: (ref, args) => h.anonymous.query(ref, args as never),
      mutation: (ref, args) => h.anonymous.mutation(ref, args as never),
      action: (ref, args) => h.anonymous.action(ref, args as never),
    };
    const caught = (await asService(transport, key)
      .query(api.content.coreCurriculumForService, { track: 'ai', not_an_argument: 1 } as never)
      .catch((e) => e)) as Error;
    expect(caught).toBeInstanceOf(Error);
    expect(`${caught.message}\n${caught.stack ?? ''}`).not.toContain(SERVICE_KEY);
  });
});
