/**
 * The "account" domain: the user's profile row. Complete in phase 0 because
 * almost every screen reads it (the header, the language of a lesson).
 *
 * `user_profiles` is family A (own row): the row read or changed is always
 * the one of `ctx.user`.
 */

import { v } from 'convex/values';
import { fail } from './lib/errors';
import { serviceQuery, userMutation, userQuery } from './lib/functions';
import { getRow, patchRow, toRow } from './lib/rows';

/** The signed-in user's profile. */
export const profile = userQuery({
  args: {},
  handler: async (ctx) => {
    const doc = await getRow(ctx, 'user_profiles', ctx.user.id);
    if (!doc) fail('not_found');
    return toRow(doc);
  },
});

/** Set the language of the interface and of the lessons. */
export const setLanguage = userMutation({
  args: { language: v.union(v.literal('es'), v.literal('en')) },
  handler: async (ctx, { language }) => {
    const doc = await getRow(ctx, 'user_profiles', ctx.user.id);
    if (!doc) fail('not_found');
    await patchRow(ctx, 'user_profiles', doc, { language });
    return null;
  },
});

/**
 * A user's profile for the server acting on its own: the webhooks, the limits
 * of rate-limit.ts and the scripts. Null if there is none.
 */
export const profileOf = serviceQuery({
  args: { user_id: v.string() },
  handler: async (ctx, { user_id }) => {
    const doc = await getRow(ctx, 'user_profiles', user_id);
    return doc ? toRow(doc) : null;
  },
});
