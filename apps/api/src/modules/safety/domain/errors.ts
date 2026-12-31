/** A broken safety rule: a stable code callers match on, and a message for people. */
export class SafetyDomainError extends Error {
  override readonly name = 'SafetyDomainError';
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
