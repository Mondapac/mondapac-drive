import type {
  CallContext,
  Id,
  MarketContext,
  MarketId,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { DeliveryForBilling } from '../../delivery';
import type { FeeLine } from '../domain/fee-lines';
import type { StatementPeriod } from '../domain/periods';
import type { MarketBillingSettings } from '../domain/settings';
import type { KindTotals, Statement, StatementStatus } from '../domain/statement';

/** Which lines a statement is made of: the ones it issued, or the open ones a draft would take. */
export type LineSelector =
  | { readonly kind: 'statement'; readonly statementId: string }
  | {
      /** The merchant's lines no statement has taken, that occurred before `before`. */
      readonly kind: 'open';
      readonly merchantId: string;
      readonly before: Temporal.Instant;
      /** Only lines in this currency (the statement's): other currencies are never summed in. */
      readonly currency: string;
    };

/**
 * The append-only fee lines of one Market. Every method runs inside the caller's unit of work;
 * writes in a read-write unit. A line never changes but for the statement that takes it.
 */
export interface FeeLineRepository {
  /**
   * Inserts the line. False, and nothing written, when it is already there: its (kind, source)
   * is taken, or a line of that kind (a delivery fee, a cancellation fee, a credit) exists for that delivery.
   */
  insert(market: MarketContext, line: FeeLine): Promise<boolean>;
  /**
   * What a delivery has been billed so far: how many delivery-fee and cancellation-fee lines it
   * has, and the sum of their amounts and of the tax inside them (positive).
   */
  billedFor(
    market: MarketContext,
    deliveryId: string,
  ): Promise<{ readonly lines: number; readonly amount: bigint; readonly tax: bigint }>;
  /** The sum of the credits booked for a delivery, as a positive amount. */
  creditedFor(market: MarketContext, deliveryId: string): Promise<bigint>;
  /** What the selected lines sum to, per kind (kinds without a line are absent). */
  totals(market: MarketContext, selector: LineSelector): Promise<KindTotals[]>;
  /**
   * How many delivery-fee lines of the selection carry a reported checkout fee, and the sum of
   * those fees: the headline of the reconciliation, in one grouped read (no line is loaded).
   */
  reportedTotals(
    market: MarketContext,
    selector: LineSelector,
  ): Promise<{ readonly count: number; readonly checkoutTotal: bigint }>;
  /** How many open lines of the merchant before the selector's end are in another currency. */
  otherCurrencyCount(market: MarketContext, selector: LineSelector): Promise<number>;
  /** The delivery-fee lines that carry a checkout fee, in listing order, at most `limit`. */
  reportedFees(market: MarketContext, selector: LineSelector, limit: number): Promise<FeeLine[]>;
  /** A page of the selected lines in listing order (occurred, then id), and how many there are. */
  page(
    market: MarketContext,
    selector: LineSelector,
    window: { readonly skip: number; readonly take: number },
  ): Promise<{ readonly lines: FeeLine[]; readonly total: number }>;
  /** Sets the statement on the open lines the selector names; answers how many it took. */
  assign(market: MarketContext, selector: LineSelector, statementId: string): Promise<number>;
  /** One line by id (package 109). */
  findById(market: MarketContext, id: string): Promise<FeeLine | undefined>;
  /**
   * What a delivery's lines sum to so far, every kind (credits negative), in its currency; only
   * the merchant's lines when `merchantId` is given; only the lines recorded up to and including
   * `upTo` when given (a webhook's total as of its line, package 109).
   */
  deliveryTotal(
    market: MarketContext,
    deliveryId: string,
    merchantId?: string,
    upTo?: Pick<FeeLine, 'id' | 'createdAt'>,
  ): Promise<DeliveryFeeTotal | undefined>;
  /**
   * A merchant's lines in the order they were recorded (created, then id), after the `after`
   * line when given, at most `limit` (package 109).
   */
  merchantLines(market: MarketContext, query: MerchantLineQuery): Promise<FeeLine[]>;
}
export const FEE_LINE_REPOSITORY = Symbol('FeeLineRepository');

/** What one delivery has been charged so far: the sum of its lines and the tax inside. */
export interface DeliveryFeeTotal {
  readonly amount: bigint;
  readonly tax: bigint;
  readonly currency: string;
  readonly lines: number;
}

/** The merchant's fee-line listing (package 109). */
export interface MerchantLineQuery {
  readonly merchantId: string;
  readonly deliveryId?: string;
  readonly externalReference?: string;
  /** Only lines recorded at or after this instant. */
  readonly recordedFrom?: Temporal.Instant;
  /** The last line of the previous page: lines recorded after it. */
  readonly after?: string;
  readonly limit: number;
}

export interface StatementFilter {
  readonly merchantId?: string;
  readonly status?: StatementStatus;
  readonly limit: number;
}

/** The statements of one Market, inside the caller's unit of work. */
export interface StatementRepository {
  findById(market: MarketContext, id: Id<'Statement'>): Promise<Statement | undefined>;
  findByPeriod(
    market: MarketContext,
    merchantId: string,
    period: StatementPeriod,
    periodStart: Temporal.PlainDate,
  ): Promise<Statement | undefined>;
  /** Newest period first. */
  list(market: MarketContext, filter: StatementFilter): Promise<Statement[]>;
  /** The merchant's drafts whose period starts before `periodStart`, oldest first (at most 50). */
  earlierDrafts(
    market: MarketContext,
    merchantId: string,
    periodStart: Temporal.PlainDate,
  ): Promise<Statement[]>;
  /** Inserts a draft; false when the merchant already has a statement of that period. */
  insert(market: MarketContext, statement: Statement): Promise<boolean>;
  /** Saves the statement's mutable columns over `fromVersion`; false when it moved on. */
  update(market: MarketContext, statement: Statement, fromVersion: number): Promise<boolean>;
}
export const STATEMENT_REPOSITORY = Symbol('StatementRepository');

/** Delivery's fee read, as billing needs it (an adapter over delivery's system read). */
export interface DeliveryFees {
  feeOf(context: CallContext, deliveryId: string): Promise<DeliveryForBilling | undefined>;
}
export const DELIVERY_FEES = Symbol('DeliveryFees');

/** The billing settings of the Markets this deployment hosts. */
export interface BillingSettingsProvider {
  get(marketId: MarketId): MarketBillingSettings;
}
export const BILLING_SETTINGS = Symbol('BillingSettingsProvider');
