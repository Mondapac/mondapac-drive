import { err, type Result } from '@mondapac-drive/shared-kernel';
import { IncentivesDomainError } from '../domain/errors';

/** A refused incentives request: a stable code API clients match on, and a message for people. */
export interface IncentivesFailure {
  readonly code: string;
  readonly message: string;
}

export const ACCESS_DENIED: IncentivesFailure = Object.freeze({
  code: 'access.denied',
  message: 'Not allowed',
});

export const INCENTIVES_OFF: IncentivesFailure = Object.freeze({
  code: 'incentives.off',
  message: 'Incentives are off in the settings',
});

export const CAMPAIGN_NOT_FOUND: IncentivesFailure = Object.freeze({
  code: 'incentives.campaign.not-found',
  message: 'No such campaign',
});

export const AREA_UNKNOWN: IncentivesFailure = Object.freeze({
  code: 'incentives.campaign.area-unknown',
  message: 'No such service area',
});

export const TOO_MANY_OPEN: IncentivesFailure = Object.freeze({
  code: 'incentives.campaign.too-many',
  message: 'Too many campaigns are open; end or cancel one first',
});

/** Runs work and answers a broken domain rule as its refusal. */
export async function refusingBrokenRules<T>(
  work: () => Promise<Result<T, IncentivesFailure>>,
): Promise<Result<T, IncentivesFailure>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof IncentivesDomainError) {
      return err({ code: error.code, message: error.message });
    }
    throw error;
  }
}
