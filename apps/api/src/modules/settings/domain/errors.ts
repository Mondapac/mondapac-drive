/** A settings rule was broken. `code` is stable and is what API clients match on. */
export class SettingsDomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly issues?: readonly string[],
  ) {
    super(message);
    this.name = 'SettingsDomainError';
  }
}
