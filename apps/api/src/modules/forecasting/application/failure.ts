import { err, type Result } from '@mondapac-drive/shared-kernel';
import { ForecastingDomainError } from '../domain/errors';

/** A refused forecasting request: a stable code API clients match on, and a message for people. */
export interface ForecastingFailure {
  readonly code: string;
  readonly message: string;
}

export const ACCESS_DENIED: ForecastingFailure = Object.freeze({
  code: 'access.denied',
  message: 'Not allowed',
});

/** The forecast is off in the Market's settings. */
export const FORECAST_OFF: ForecastingFailure = Object.freeze({
  code: 'forecasting.off',
  message: 'The demand forecast is off in the settings',
});

/** In shadow, open shifts are not offered to couriers. */
export const FORECAST_SHADOW: ForecastingFailure = Object.freeze({
  code: 'forecasting.shadow',
  message: 'The forecast runs in shadow: open shifts are not offered to couriers',
});

export const AREA_UNKNOWN: ForecastingFailure = Object.freeze({
  code: 'forecasting.service-area.unknown',
  message: 'No such service area',
});

export const OPEN_SHIFT_NOT_FOUND: ForecastingFailure = Object.freeze({
  code: 'forecasting.open-shift.not-found',
  message: 'No such open shift',
});

/** Runs work and answers a broken domain rule as its refusal. */
export async function refusingBrokenRules<T>(
  work: () => Promise<Result<T, ForecastingFailure>>,
): Promise<Result<T, ForecastingFailure>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ForecastingDomainError) {
      return err({ code: error.code, message: error.message });
    }
    throw error;
  }
}
