import type { ProfileDocument } from '../api/schemas';

/** How many days ahead an expiring document is flagged. */
export const EXPIRY_WARNING_DAYS = 30;

export interface DocumentsSummary {
  /** Rejected or revoked: the courier must act. */
  readonly attention: number;
  /** Still valid but expiring within the warning window. */
  readonly expiring: number;
  readonly total: number;
}

/** The documents line of the account screen, from the courier's fleet profile. */
export function summariseDocuments(
  documents: readonly ProfileDocument[],
  nowMs: number,
): DocumentsSummary {
  const horizon = nowMs + EXPIRY_WARNING_DAYS * 86_400_000;
  let attention = 0;
  let expiring = 0;
  for (const document of documents) {
    if (document.status === 'rejected' || document.status === 'revoked') {
      attention += 1;
      continue;
    }
    const expires = document.expiresAt ? Date.parse(document.expiresAt) : Number.NaN;
    if (!Number.isNaN(expires) && expires <= horizon) expiring += 1;
  }
  return { attention, expiring, total: documents.length };
}
