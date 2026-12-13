import { err, type Result } from '@mondapac-drive/shared-kernel';
import { BillingDomainError } from '../domain/errors';

/** A refused billing request: a stable code callers match on, and a message for people. */
export interface BillingFailure {
  readonly code: string;
  readonly message: string;
}

/** Runs domain code and turns a broken domain rule into an `err`; anything else is rethrown. */
export async function refusingBrokenRules<T>(
  work: () => Promise<Result<T, BillingFailure>>,
): Promise<Result<T, BillingFailure>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof BillingDomainError) {
      return err({ code: error.code, message: error.message });
    }
    throw error;
  }
}

/** The refusal of an actor of the wrong population, after the gate admitted its keys. */
export const ACCESS_DENIED: BillingFailure = Object.freeze({
  code: 'access.denied',
  message: 'Not allowed',
});

export const STATEMENT_NOT_FOUND: BillingFailure = Object.freeze({
  code: 'statement.not-found',
  message: 'No such statement',
});

export const unknownDelivery = (deliveryId: string): BillingFailure => ({
  code: 'billing.unknown-delivery',
  message: `Delivery knows no delivery ${deliveryId}`,
});
