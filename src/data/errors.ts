/**
 * What a data call fails with. The codes are the ones the backend functions
 * throw on purpose (convex/lib/errors.ts); anything else is `unknown`.
 */

export type DataErrorCode = 'unauthenticated' | 'forbidden' | 'not_found' | 'invalid' | 'unknown';

export class DataError extends Error {
  constructor(
    public readonly code: DataErrorCode,
    message?: string,
    options?: { cause?: unknown },
  ) {
    super(message ?? code, options);
    this.name = 'DataError';
  }
}

export function isDataError(error: unknown, code?: DataErrorCode): error is DataError {
  return error instanceof DataError && (code === undefined || error.code === code);
}
