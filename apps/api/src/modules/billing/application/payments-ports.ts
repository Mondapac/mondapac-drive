import type {
  Clock,
  IdGenerator,
  MarketContext,
  MarketId,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { PaymentsMarketConfig } from '../../../platform/market-config/payments-config';
import type { GatewayId } from '../../../platform/payments/payment-gateway';
import type { PaymentGateways } from '../../../platform/payments/payment-gateways';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { ApprovalKind, ApprovalStatus, PaymentApproval } from '../domain/approval';
import type { Charge, ChargeStatus, Refund } from '../domain/charge';
import type { PaymentAccount, PaymentMethod } from '../domain/payment-account';
import type { WalletEntry } from '../domain/wallet';
import type { FeeLineRepository, StatementRepository } from './ports';

export interface ChargeFilter {
  readonly merchantId?: string;
  readonly status?: ChargeStatus;
  readonly overpaid?: boolean;
  readonly limit: number;
}

export interface ApprovalFilter {
  readonly status?: ApprovalStatus;
  readonly merchantId?: string;
  readonly limit: number;
}

/**
 * Billing's payment tables (package 105), inside the caller's unit of work. A save checks the
 * version the row had (`version - 1`) and throws StaleAggregateError when it moved on.
 */
export interface PaymentsRepository {
  accountOf(market: MarketContext, merchantId: string): Promise<PaymentAccount | undefined>;
  accountById(market: MarketContext, id: string): Promise<PaymentAccount | undefined>;
  accountByCustomer(
    market: MarketContext,
    gateway: GatewayId,
    customerRef: string,
  ): Promise<PaymentAccount | undefined>;
  /** Held first, then by merchant. */
  listAccounts(
    market: MarketContext,
    filter: { readonly held?: boolean; readonly limit: number },
  ): Promise<PaymentAccount[]>;
  /** The accounts reviewed longest ago (never reviewed first). */
  accountsToReview(market: MarketContext, limit: number): Promise<PaymentAccount[]>;
  /** False when the merchant already has an account. */
  insertAccount(market: MarketContext, account: PaymentAccount): Promise<boolean>;
  saveAccount(market: MarketContext, account: PaymentAccount): Promise<void>;

  /** The account's methods, oldest first; removed ones only when asked. */
  methodsOf(
    market: MarketContext,
    accountId: string,
    withRemoved?: boolean,
  ): Promise<PaymentMethod[]>;
  /** Inserts, or puts back a removed one with the same reference; answers the stored row. */
  keepMethod(market: MarketContext, method: PaymentMethod): Promise<PaymentMethod>;
  removeMethod(market: MarketContext, id: string, at: Temporal.Instant): Promise<void>;

  /** False when a live charge of the same statement exists (the database's unique index). */
  insertCharge(market: MarketContext, charge: Charge): Promise<boolean>;
  saveCharge(market: MarketContext, charge: Charge): Promise<void>;
  chargeById(market: MarketContext, id: string): Promise<Charge | undefined>;
  chargeByRef(market: MarketContext, ref: string): Promise<Charge | undefined>;
  /** Newest first. */
  charges(market: MarketContext, filter: ChargeFilter): Promise<Charge[]>;
  /** Gateway charges due now, and those left `sending` since before `stuckBefore`. */
  dueCharges(
    market: MarketContext,
    now: Temporal.Instant,
    stuckBefore: Temporal.Instant,
    limit: number,
  ): Promise<Charge[]>;
  /** Charges `processing` since before `before` (a webhook may have been lost). */
  processingCharges(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<Charge[]>;
  /** The charges of these statements, newest first. */
  statementCharges(market: MarketContext, statementIds: readonly string[]): Promise<Charge[]>;

  insertRefund(market: MarketContext, refund: Refund): Promise<void>;
  saveRefund(market: MarketContext, refund: Refund): Promise<void>;
  refundByRef(market: MarketContext, ref: string): Promise<Refund | undefined>;
  refundsOf(market: MarketContext, chargeId: string): Promise<Refund[]>;

  /** False when the source already has an entry of that kind. */
  addWalletEntry(market: MarketContext, entry: WalletEntry): Promise<boolean>;
  walletBalance(market: MarketContext, accountId: string): Promise<bigint>;
  /** Newest first. */
  walletEntries(market: MarketContext, accountId: string, limit: number): Promise<WalletEntry[]>;

  insertApproval(market: MarketContext, approval: PaymentApproval): Promise<void>;
  saveApproval(market: MarketContext, approval: PaymentApproval): Promise<void>;
  approvalById(market: MarketContext, id: string): Promise<PaymentApproval | undefined>;
  /** Newest first. */
  approvals(market: MarketContext, filter: ApprovalFilter): Promise<PaymentApproval[]>;
  /** The pending requests of a kind on a target. */
  pendingFor(
    market: MarketContext,
    targetId: string,
    kind: ApprovalKind,
  ): Promise<PaymentApproval[]>;

  /** Records a handled webhook event; false when it was handled before. */
  recordProviderEvent(
    market: MarketContext,
    event: {
      readonly gateway: GatewayId;
      readonly eventId: string;
      readonly type: string;
      readonly at: Temporal.Instant;
    },
  ): Promise<boolean>;
  /** Deletes handled events received before `before`; answers how many. */
  purgeProviderEvents(market: MarketContext, before: Temporal.Instant): Promise<number>;
}
export const PAYMENTS_REPOSITORY = Symbol('PaymentsRepository');

/** What the payment rules read of a Market: its `payments` settings, currency and zone. */
export interface MarketPaymentSettings {
  readonly payments: PaymentsMarketConfig;
  readonly currency: string;
  readonly timezone: string;
}

/** The payment settings in force (read per use: a panel change applies at once). */
export interface PaymentSettingsProvider {
  get(marketId: MarketId): MarketPaymentSettings;
}
export const PAYMENT_SETTINGS = Symbol('PaymentSettingsProvider');

export interface PaymentsDependencies {
  readonly payments: PaymentsRepository;
  readonly lines: FeeLineRepository;
  readonly statements: StatementRepository;
  readonly settings: PaymentSettingsProvider;
  readonly gateways: PaymentGateways;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}
