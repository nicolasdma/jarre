/**
 * Jarre's schema: the single source of truth for every stored shape (plan 3.1).
 * Row types come from here (src/data/types.ts); nobody writes a row interface by hand.
 *
 * The 41 live tables keep the Postgres row shape (same field names, same `id`,
 * ISO dates as text). The 7 new tables and the 6 shape changes are the ones of
 * plan 3.5 and 3.6, each explained next to its definition in convex/tables/.
 *
 * Shared file: closed in phase 0 (plan 5.1).
 */

import { defineSchema } from 'convex/server';
import { accountTables } from './tables/account';
import { contentTables } from './tables/content';
import { evaluationsTables } from './tables/evaluations';
import { filesTables } from './tables/files';
import { notesTables } from './tables/notes';
import { progressTables } from './tables/progress';
import { reviewTables } from './tables/review';
import { translationsTables } from './tables/translations';
import { userResourcesTables } from './tables/userResources';
import { voiceTables } from './tables/voice';

export default defineSchema({
  ...accountTables,
  ...contentTables,
  ...evaluationsTables,
  ...filesTables,
  ...notesTables,
  ...progressTables,
  ...reviewTables,
  ...translationsTables,
  ...userResourcesTables,
  ...voiceTables,
});
