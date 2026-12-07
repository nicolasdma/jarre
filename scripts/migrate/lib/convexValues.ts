/**
 * What a document must be for Convex to store it, checked before anything is
 * written (plan 5.2.1, risk 12):
 *
 * - the schema's validator for its table (convex-helpers `validate`, the same
 *   rules Convex applies on insert);
 * - the value limits of docs.convex.dev/production/state/limits: 1 MiB per
 *   document, 8,192 items per array, 1,024 fields per object, 16 levels of
 *   nesting; field names without a leading `$`, in non-control ASCII, at most
 *   1,024 characters (convex/values `validateObjectField`), and no user field
 *   starting with `_` at the top level.
 *
 * The size is the UTF-8 length of the document as JSON. Convex measures its
 * own encoding, which is close to that; anything past WARN_BYTES is reported
 * so the real limit is never met by surprise.
 */

import { validate } from 'convex-helpers/validators';
import schema from '../../../convex/schema';
import type { TargetTable } from './tables';

export const MAX_DOCUMENT_BYTES = 1024 * 1024;
export const WARN_BYTES = 900 * 1024;
export const MAX_ARRAY_ITEMS = 8192;
export const MAX_OBJECT_FIELDS = 1024;
export const MAX_NESTING = 16;
const MAX_FIELD_NAME = 1024;

const encoder = new TextEncoder();

export function jsonBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).length;
}

/** The breaks of Convex's value rules inside a document, each with the path where it happens. */
export function valueProblems(doc: Record<string, unknown>): string[] {
  const problems: string[] = [];
  for (const key of Object.keys(doc)) {
    if (key.startsWith('_')) problems.push(`${key}: a top-level field cannot start with "_"`);
  }
  walk(doc, '', 1, problems);
  return problems;
}

function walk(value: unknown, path: string, depth: number, problems: string[]): void {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) problems.push(`${path || '.'}: non-finite number`);
    return;
  }
  if (depth > MAX_NESTING) {
    problems.push(`${path}: nested deeper than ${MAX_NESTING} levels`);
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_ARRAY_ITEMS) problems.push(`${path}: array of ${value.length} items (max ${MAX_ARRAY_ITEMS})`);
    value.forEach((item, i) => walk(item, `${path}[${i}]`, depth + 1, problems));
    return;
  }
  const keys = Object.keys(value);
  if (keys.length > MAX_OBJECT_FIELDS) problems.push(`${path}: object with ${keys.length} fields (max ${MAX_OBJECT_FIELDS})`);
  for (const key of keys) {
    const at = path ? `${path}.${key}` : key;
    const bad = fieldNameProblem(key);
    if (bad) problems.push(`${at}: field name ${bad}`);
    walk((value as Record<string, unknown>)[key], at, depth + 1, problems);
  }
}

function fieldNameProblem(key: string): string | null {
  if (key.length === 0) return 'is empty';
  if (key.length > MAX_FIELD_NAME) return `longer than ${MAX_FIELD_NAME} characters`;
  if (key.startsWith('$')) return 'starts with "$"';
  for (let i = 0; i < key.length; i++) {
    const code = key.charCodeAt(i);
    if (code < 32 || code >= 127) return 'has a character outside non-control ASCII';
  }
  return null;
}

/** Every table the schema declares. */
export function schemaTableNames(): string[] {
  return Object.keys(schema.tables);
}

/** A table's validator as plain data (kind, fields, members, value, element), for fixtures and reports. */
export function tableValidator(table: TargetTable): { kind: string; fields: Record<string, unknown> } {
  return schema.tables[table].validator as unknown as { kind: string; fields: Record<string, unknown> };
}

/** Why the table's validator refuses the document, or null if it accepts it. */
export function schemaProblem(table: TargetTable, doc: Record<string, unknown>): string | null {
  const validator = schema.tables[table].validator;
  try {
    validate(validator, doc, { throw: true });
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}
