import type { Temporal } from '@mondapac-drive/shared-kernel';

// A prepaid merchant's wallet (package 105): an append-only list of entries whose sum is the
// balance. A top-up adds; an issued statement and a refunded top-up take away.

export const WALLET_ENTRY_KINDS = ['top-up', 'statement', 'refund'] as const;
export type WalletEntryKind = (typeof WALLET_ENTRY_KINDS)[number];

export interface WalletEntry {
  readonly id: string;
  readonly accountId: string;
  readonly merchantId: string;
  readonly kind: WalletEntryKind;
  /** Signed: a top-up is positive, a statement negative. */
  readonly amount: bigint;
  readonly currency: string;
  /** The charge, statement or refund it comes from: one entry per source and kind. */
  readonly sourceId: string;
  readonly occurredAt: Temporal.Instant;
}
