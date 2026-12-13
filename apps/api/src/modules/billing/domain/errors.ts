/** A rule of the billing domain was broken. `code` is stable and is what API clients match on. */
export class BillingDomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'BillingDomainError';
  }
}
