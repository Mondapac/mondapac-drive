/** A rule of the forecasting domain was broken. `code` is stable and is what API clients match on. */
export class ForecastingDomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ForecastingDomainError';
  }
}
