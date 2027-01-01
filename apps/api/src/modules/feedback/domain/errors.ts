/** A rule of the feedback domain was broken. `code` is stable and is what API clients match on. */
export class FeedbackDomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'FeedbackDomainError';
  }
}
