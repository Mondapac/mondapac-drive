import { err, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { SafetyDomainError } from '../domain/errors';

/** A refused safety request: a stable code callers match on, and a message for people. */
export interface SafetyFailure {
  readonly code: string;
  readonly message: string;
}

/** Runs domain code and turns a broken domain rule into an `err`; anything else is rethrown. */
export async function refusingBrokenRules<T>(
  work: () => Promise<Result<T, SafetyFailure>>,
): Promise<Result<T, SafetyFailure>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof SafetyDomainError)
      return err({ code: error.code, message: error.message });
    throw error;
  }
}

const failure = (code: string, message: string): SafetyFailure => Object.freeze({ code, message });

export const ACCESS_DENIED = failure('access.denied', 'Not allowed');
export const ALERT_NOT_FOUND = failure('safety.alert-not-found', 'No such alert');
export const CHECK_IN_NOT_FOUND = failure('safety.check-in-not-found', 'No such check-in');
export const REPORT_NOT_FOUND = failure('safety.report-not-found', 'No such report');
export const ZONE_NOT_FOUND = failure('safety.zone-not-found', 'No such zone');
export const DELIVERY_NOT_FOUND = failure('safety.delivery-not-found', 'Not your delivery');
export const CONFLICT = failure('safety.conflict', 'Changed meanwhile; try again');
export const FEATURE_OFF = failure('safety.feature-off', 'This safety tool is off in this Market');
export const INVALID = (message: string): SafetyFailure => failure('validation.failed', message);

/** The account of the signed-in admin, or null for any other actor. */
export function adminOf(context: CallContext): string | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'admin' ? actor.accountId : null;
}

/** The account of the signed-in courier, or null for any other actor. */
export function courierOf(context: CallContext): string | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'courier' ? actor.accountId : null;
}
