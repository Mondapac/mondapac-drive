/** A broken communications rule: a stable code and a message with no personal data. */
export class CommunicationsDomainError extends Error {
  override readonly name = 'CommunicationsDomainError';
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
