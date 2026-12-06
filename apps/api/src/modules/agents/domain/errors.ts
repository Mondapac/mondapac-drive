/** A rule of the agent hub was broken. `code` is stable and is what API clients match on. */
export class AgentsDomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AgentsDomainError';
  }
}
