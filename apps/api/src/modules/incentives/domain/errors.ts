/** A rule of the incentives domain was broken. `code` is stable and is what API clients match on. */
export class IncentivesDomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'IncentivesDomainError';
  }
}
