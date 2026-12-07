/**
 * The "translations" port: what the app asks of this domain, as named use cases (plan
 * 3.2), never a generic CRUD. Owned by front A (plan 5.3), which fills it.
 * Rows are `Row<'table'>` from ../types; nothing here names the backend.
 */

// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- empty until front A fills it
export interface TranslationsPort {}
