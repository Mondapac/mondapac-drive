/** A rule of the integrity module was broken. `code` is stable and is what API clients match on. */
export class IntegrityDomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'IntegrityDomainError';
  }
}
