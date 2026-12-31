import { err, type Result } from '@mondapac-drive/shared-kernel';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import { IntegrityDomainError } from '../domain/errors';

/** A refused integrity request: a stable code callers match on, and a message for people. */
export interface IntegrityFailure {
  readonly code: string;
  readonly message?: string;
}

/**
 * Runs domain code and turns a broken domain rule into an `err`, and a row another request
 * changed meanwhile into `integrity.conflict` (409). Anything else is rethrown.
 */
export async function refusingBrokenRules<T>(
  work: () => Promise<Result<T, IntegrityFailure>>,
): Promise<Result<T, IntegrityFailure>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof IntegrityDomainError) {
      return err({ code: error.code, message: error.message });
    }
    if (error instanceof StaleAggregateError) {
      return err({ code: 'integrity.conflict', message: 'Changed meanwhile: read it again' });
    }
    throw error;
  }
}

export const ACCESS_DENIED: IntegrityFailure = Object.freeze({
  code: 'access.denied',
  message: 'Not allowed',
});

export const CASE_NOT_FOUND: IntegrityFailure = Object.freeze({
  code: 'integrity.case-not-found',
  message: 'No such case',
});
