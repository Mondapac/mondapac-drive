import { err, parseId, type Result } from '@mondapac-drive/shared-kernel';
import { CommunicationsDomainError } from '../domain/errors';

/** A refused communications request: a stable code and no personal data. */
export interface CommunicationsFailure {
  readonly code: string;
  readonly message?: string;
  readonly retryAfterSeconds?: number;
}

const refusal = (code: string): CommunicationsFailure => Object.freeze({ code });

export const ACCESS_DENIED = refusal('access.denied');
export const DELIVERY_NOT_FOUND = refusal('communications.delivery-not-found');
export const CHAT_CLOSED = refusal('communications.chat-closed');
export const LINK_UNAVAILABLE = refusal('communications.link-unavailable');
export const MESSAGE_NOT_FOUND = refusal('communications.message-not-found');
export const REPORT_NOT_FOUND = refusal('communications.report-not-found');
export const RELAY_NOT_FOUND = refusal('communications.relay-not-found');
export const SIGNATURE_INVALID = refusal('communications.webhook-signature-invalid');

/** Runs domain code and turns a broken domain rule into an `err`. Anything else is rethrown. */
export async function refusingBrokenRules<T>(
  work: () => Promise<Result<T, CommunicationsFailure>>,
): Promise<Result<T, CommunicationsFailure>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CommunicationsDomainError) {
      return err({ code: error.code, message: error.message });
    }
    throw error;
  }
}

export const isId = (value: unknown): value is string =>
  typeof value === 'string' && parseId(value).ok;

/** A list's `limit` (1 to 100, default 50) and `after` cursor. Throws `validation.failed`. */
export function pageOf(input: { readonly limit?: unknown; readonly after?: unknown }): {
  readonly limit: number;
  readonly after?: string;
} {
  const limit = input.limit ?? 50;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new CommunicationsDomainError('validation.failed', 'limit must be 1 to 100');
  }
  if (input.after === undefined) return { limit };
  if (!isId(input.after)) {
    throw new CommunicationsDomainError('validation.failed', 'after is malformed');
  }
  return { limit, after: input.after };
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly next: string | null;
}

/** A page from `limit + 1` rows read. */
export function pageFrom<R, T>(
  rows: readonly R[],
  limit: number,
  id: (row: R) => string,
  view: (row: R) => T,
): Page<T> {
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  return {
    items: shown.map(view),
    next: rows.length > limit && last !== undefined ? id(last) : null,
  };
}
