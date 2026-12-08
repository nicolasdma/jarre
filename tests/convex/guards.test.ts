/**
 * Guard (plan 6.2): every public function of convex/ is built with one of the
 * five wrappers of lib/functions.ts, so none exists without a session check or
 * the service key. The only exception is convex/auth.ts, which is the session.
 */

import { describe, expect, it } from 'vitest';
import { WRAPPER_MARK } from '../../convex/lib/functions';
import { bareConvex, modules } from './harness';

const EXEMPT_MODULES = new Set(['auth.ts']);

type RegisteredFunction = {
  isPublic?: boolean;
  isQuery?: boolean;
  isMutation?: boolean;
  isAction?: boolean;
  [WRAPPER_MARK]?: string;
};

describe('every public Convex function goes through a wrapper', () => {
  it('finds no bare query, mutation or action', async () => {
    bareConvex(); // the environment the modules read when they load
    const bare: string[] = [];
    let checked = 0;
    for (const [path, load] of Object.entries(modules)) {
      const file = path.replace(/^.*\/convex\//, '');
      if (file.startsWith('_generated/') || file.startsWith('tables/') || file.endsWith('.config.ts') || EXEMPT_MODULES.has(file)) continue;
      const exported = (await load()) as Record<string, unknown>;
      for (const [name, value] of Object.entries(exported)) {
        if (typeof value !== 'function') continue;
        const fn = value as unknown as RegisteredFunction;
        if (!fn.isPublic) continue;
        if (!(fn.isQuery || fn.isMutation || fn.isAction)) continue;
        checked++;
        if (!fn[WRAPPER_MARK]) bare.push(`${file}:${name}`);
      }
    }
    expect(bare).toEqual([]);
    // account.ts alone has three: a count of zero means the walk broke, not that all is well.
    expect(checked).toBeGreaterThanOrEqual(3);
  });
});
