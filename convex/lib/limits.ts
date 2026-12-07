/**
 * Bounds on what one call may send or ask for. A user function reads the
 * caller's arguments as given: an array or a count with no bound makes one
 * call read or write as much as the caller likes, so every list argument is
 * checked with `assertFew` and every count is clamped with `bounded`.
 */

import { fail } from './errors';

/** The most ids one call may name: a page names a handful, the library a few dozen. */
export const MAX_IDS = 500;
/** The most items one write may carry (questions of an evaluation, links of an ingest, suggestions). */
export const MAX_ITEMS = 200;
/** The most strings one memory entry may add to one list. */
export const MAX_MEMORY_STRINGS = 50;
/** The largest free-form state one save may store (learn progress), as JSON characters. */
export const MAX_STATE_CHARS = 200_000;
/** The most rows a count or page may read. */
export const MAX_PAGE = 500;

/** Refuse a list longer than `max`. */
export function assertFew(list: readonly unknown[], what: string, max: number = MAX_IDS): void {
  if (list.length > max) fail('invalid', `at most ${max} ${what}`);
}

/** Refuse free-form state whose JSON is longer than `max` characters. */
export function assertSmallState(value: unknown, what: string, max: number = MAX_STATE_CHARS): void {
  const json = JSON.stringify(value ?? null);
  if (json.length > max) fail('invalid', `${what} is larger than ${max} characters`);
}

/** A count the caller asked for, as a whole number from 0 to `max`. */
export function bounded(n: number, max: number = MAX_PAGE): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(Math.floor(n), max));
}
