/**
 * The one seam of types between the app and the backend (plan 3.2): a stored
 * row is the document of convex/schema.ts without the two fields Convex adds.
 * Nobody writes a row interface by hand (tests/guards/data-layer.test.ts).
 *
 * To change backend, this import is the line that changes.
 */

import type { Doc, TableNames } from '../../convex/_generated/dataModel';

export type TableName = TableNames;

export type Row<T extends TableName> = Omit<Doc<T>, '_id' | '_creationTime'>;

export type Language = 'es' | 'en';
