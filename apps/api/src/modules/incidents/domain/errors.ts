/** A rule of the incidents domain was broken. `code` is stable and is what API clients match on. */
export class IncidentsDomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'IncidentsDomainError';
  }
}
