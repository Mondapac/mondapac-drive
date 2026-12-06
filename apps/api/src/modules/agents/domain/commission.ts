import {
  money,
  parseMinorUnits,
  scaleMoney,
  Temporal,
  type Id,
  type Money,
} from '@mondapac-drive/shared-kernel';
import { AgentsDomainError } from './errors';
import { BPS } from './rates';

/** Where a net-sales fact came from. */
export const SALE_SOURCES = ['webhook', 'import'] as const;
export type SaleSource = (typeof SALE_SOURCES)[number];

/**
 * One fact of a shop's net sales (`marketplace.shop-net-sales.v1`): net = after discounts and
 * refunds, without GST (the marketplace's unit-economics "net merchandise value"; a refund is a
 * negative fact under a new id). It names one seller order, or a summary over a period.
 */
export interface NetSale {
  readonly id: string;
  readonly shopId: string;
  readonly orderId: string | null;
  readonly period: string | null;
  readonly netSales: Money;
  readonly occurredAt: Temporal.Instant;
}

/** One commission line: what one sale earned the agent that referred its shop then. */
export interface CommissionLine {
  readonly id: Id<'CommissionLine'>;
  readonly saleId: string;
  readonly agentId: Id<'Agent'>;
  readonly referralId: Id<'Referral'>;
  readonly shopId: string;
  readonly orderId: string | null;
  readonly netSales: Money;
  readonly rateBps: number;
  readonly commission: Money;
  readonly occurredAt: Temporal.Instant;
  readonly recordedAt: Temporal.Instant;
  readonly statementId: Id<'Statement'> | null;
}

/** The largest net amount of one fact, either way: a bound against a typo, not a policy. */
export const MAX_NET_SALES_MINOR = 10_000_000_000n;

/**
 * The commission on `netSales` at `rateBps`: `netSales x rateBps / 10 000`, rounded half away
 * from zero to the currency's minor unit. Symmetric, so the refund of a sale (the same amount,
 * negative) takes back exactly what the sale earned.
 */
export function commissionOf(netSales: Money, rateBps: number): Money {
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > BPS) {
    throw new AgentsDomainError('validation.failed', 'rateBps must be from 0 to 10000');
  }
  return scaleMoney(netSales, BigInt(rateBps), BigInt(BPS), 'half-up');
}

const FACT_ID = /^[A-Za-z0-9._:-]{1,100}$/;
const ORDER_ID = /^[A-Za-z0-9._:-]{1,100}$/;
const SHOP_ID = /^[A-Za-z0-9._:-]{1,64}$/;
const DAY_RANGE = /^([0-9]{4}-[0-9]{2}-[0-9]{2})\/([0-9]{4}-[0-9]{2}-[0-9]{2})$/;
const SIGNED_MINOR = /^-?(0|[1-9][0-9]{0,15})$/;

/** What the wire may carry for one fact, before it is checked. */
export interface NetSaleInput {
  readonly id: unknown;
  readonly shopId: unknown;
  readonly orderId?: unknown;
  readonly period?: unknown;
  /** Integer minor units as a string, with an optional leading minus. */
  readonly netAmount: unknown;
  readonly currency: unknown;
  readonly occurredAt: unknown;
}

/**
 * Checks one fact as it arrived (the webhook or a CSV row): ids in their alphabets, exactly one
 * of an order id or a period `YYYY-MM-DD/YYYY-MM-DD`, a signed amount of minor units in the
 * Market's currency within {@link MAX_NET_SALES_MINOR}, and an instant not after `now` plus a
 * minute of clock skew. Throws `validation.failed` or `agents.sale-currency`.
 */
export function parseNetSale(
  input: NetSaleInput,
  marketCurrency: string,
  now: Temporal.Instant,
): NetSale {
  const invalid = (path: string) =>
    new AgentsDomainError('validation.failed', `${path} is missing or malformed`);
  if (typeof input.id !== 'string' || !FACT_ID.test(input.id)) throw invalid('id');
  if (typeof input.shopId !== 'string' || !SHOP_ID.test(input.shopId)) throw invalid('shopId');
  const orderId = input.orderId ?? null;
  const period = input.period ?? null;
  if ((orderId === null) === (period === null)) throw invalid('orderId or period');
  if (orderId !== null && (typeof orderId !== 'string' || !ORDER_ID.test(orderId))) {
    throw invalid('orderId');
  }
  if (period !== null) {
    const match = typeof period === 'string' ? DAY_RANGE.exec(period) : null;
    if (match === null) throw invalid('period');
    try {
      const from = Temporal.PlainDate.from(match[1]!, { overflow: 'reject' });
      const to = Temporal.PlainDate.from(match[2]!, { overflow: 'reject' });
      if (Temporal.PlainDate.compare(from, to) > 0) throw invalid('period');
    } catch {
      throw invalid('period');
    }
  }
  if (typeof input.currency !== 'string' || !/^[A-Z]{3}$/.test(input.currency)) {
    throw invalid('currency');
  }
  if (input.currency !== marketCurrency) {
    throw new AgentsDomainError(
      'agents.sale-currency',
      `Net sales in this Market are in ${marketCurrency}`,
    );
  }
  if (typeof input.netAmount !== 'string' || !SIGNED_MINOR.test(input.netAmount)) {
    throw invalid('netAmount');
  }
  const negative = input.netAmount.startsWith('-');
  const magnitude = parseMinorUnits(negative ? input.netAmount.slice(1) : input.netAmount);
  if (!magnitude.ok || magnitude.value > MAX_NET_SALES_MINOR) throw invalid('netAmount');
  let occurredAt: Temporal.Instant;
  try {
    occurredAt = Temporal.Instant.from(String(input.occurredAt));
  } catch {
    throw invalid('occurredAt');
  }
  if (
    typeof input.occurredAt !== 'string' ||
    Temporal.Instant.compare(occurredAt, now.add({ seconds: 60 })) > 0
  ) {
    throw invalid('occurredAt');
  }
  return Object.freeze({
    id: input.id,
    shopId: input.shopId,
    orderId: orderId,
    period: period as string | null,
    netSales: money(negative ? -magnitude.value : magnitude.value, marketCurrency),
    occurredAt,
  });
}

/** The canonical text of a fact, whose hash tells a replay (same) from a clash (different). */
export function saleFingerprint(sale: NetSale): string {
  return [
    sale.id,
    sale.shopId,
    sale.orderId ?? '',
    sale.period ?? '',
    sale.netSales.amount.toString(),
    sale.netSales.currency,
    sale.occurredAt.toString(),
  ].join('\n');
}
