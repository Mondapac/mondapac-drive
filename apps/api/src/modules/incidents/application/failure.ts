import { err, type Result } from '@mondapac-drive/shared-kernel';
import { IncidentsDomainError } from '../domain/errors';

/** A refused incidents request: a stable code callers match on, and a message for people. */
export interface IncidentsFailure {
  readonly code: string;
  readonly message: string;
}

/** Runs domain code and turns a broken domain rule into an `err`; anything else is rethrown. */
export async function refusingBrokenRules<T>(
  work: () => Promise<Result<T, IncidentsFailure>>,
): Promise<Result<T, IncidentsFailure>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof IncidentsDomainError) {
      return err({ code: error.code, message: error.message });
    }
    throw error;
  }
}

export const ACCESS_DENIED: IncidentsFailure = Object.freeze({
  code: 'access.denied',
  message: 'Not allowed',
});

export const INCIDENT_NOT_FOUND: IncidentsFailure = Object.freeze({
  code: 'incident.not-found',
  message: 'No such incident',
});

export const DELIVERY_NOT_FOUND: IncidentsFailure = Object.freeze({
  code: 'incident.delivery-not-found',
  message: 'No such delivery to report on',
});

export const CONFLICT: IncidentsFailure = Object.freeze({
  code: 'incident.version-conflict',
  message: 'The incident changed meanwhile: read it again',
});

export const CREDIT_HELD: IncidentsFailure = Object.freeze({
  code: 'incident.delivery-credited',
  message: 'Another incident of this delivery holds a credit',
});
