import type { Temporal } from '@mondapac-drive/shared-kernel';
import {
  addMoney,
  compareMoney,
  money,
  subtractMoney,
  type Id,
  type Money,
} from '@mondapac-drive/shared-kernel';
import { PayoutsDomainError } from './errors';
import type { Balance } from './ledger';
import type { HoldReason } from './payout-run';
import type { InstantPayoutSettings } from './payout-settings';

// Cash out now (handoff 97): a contractor moves settled earnings to a debit card within minutes,
// for a fee, between scheduled runs. The amount asked (the gross) leaves the balance at once: the
// fee as a `fee` entry and the rest as a `payout` entry, both linked to the cash-out. The rest is
// transferred to the courier's connected account and paid out from there to the card at once
// (the provider's instant payout). A transfer refused for good gives both debits back; an
// instant payout refused for good leaves the money in the account, paid out on the account's
// normal schedule, and gives the fee back. Every number is a setting (`payouts-instant`).

/**
 * A cash-out's life. `requested`: debited, the transfer not yet made. `transferred`: the money is
 * in the courier's connected account, the instant payout not yet made. `paid`: on its way to the
 * card. `standard`: the instant payout was refused (or failed later), so the money reaches the
 * courier on the account's normal schedule and the fee is given back. `failed`: the transfer was
 * refused for good, both debits given back. `unresolved`: out of attempts on transient refusals;
 * the provider may have acted all the same, so the debits stand until an operator checks.
 */
export const INSTANT_PAYOUT_STATUSES = [
  'requested',
  'transferred',
  'paid',
  'standard',
  'failed',
  'unresolved',
] as const;
export type InstantPayoutStatus = (typeof INSTANT_PAYOUT_STATUSES)[number];

/** Transient refusals are retried, at most this many attempts per step. */
export const MAX_INSTANT_ATTEMPTS = 5;

export interface InstantPayout {
  readonly id: Id<'InstantPayout'>;
  readonly courierId: string;
  /** The courier app's idempotency key: the same key answers the same cash-out. */
  readonly key: string;
  /** 1, 2, 3, ... per courier and Market: two cash-outs asked at once cannot both be stored. */
  readonly sequence: number;
  /** What leaves the balance: `fee + net`. */
  readonly gross: Money;
  readonly fee: Money;
  /** What reaches the card, and the share of it that is tax the courier collects (AU: GST). */
  readonly net: Money;
  readonly netTax: Money;
  /** The connected account paid. */
  readonly destination: string;
  readonly status: InstantPayoutStatus;
  readonly transferId?: string;
  readonly providerPayoutId?: string;
  /** Attempts of the current step (the transfer, then the instant payout). */
  readonly attempts: number;
  readonly lastErrorCode?: string;
  readonly requestedAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  readonly version: number;
}

/** Why a cash-out is refused; the code the API answers is `payouts.instant-<reason>`. */
export type InstantRefusal =
  | 'off'
  | 'shadow'
  | 'closed-hours'
  | 'not-eligible'
  | 'run-in-progress'
  | 'below-minimum'
  | 'above-maximum'
  | 'over-available'
  | 'daily-cap'
  | 'daily-count'
  | 'fee-too-high';

/** What the courier has done today (the Market's local day): cash-outs asked, and their gross. */
export interface InstantUsage {
  readonly count: number;
  readonly gross: Money;
}

const TIME = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;

function minuteOfDay(text: string): number {
  const match = TIME.exec(text);
  if (match === null) throw new PayoutsDomainError('instant.invalid-hours', 'Hours are "HH:MM"');
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Whether `now` is inside the local hours `from` to `to` (to excluded). A `to` before `from`
 * spans midnight (22:00 to 06:00); equal times mean all day.
 */
export function withinHours(
  hours: { readonly from: string; readonly to: string },
  timezone: string,
  now: Temporal.Instant,
): boolean {
  const from = minuteOfDay(hours.from);
  const to = minuteOfDay(hours.to);
  if (from === to) return true;
  const local = now.toZonedDateTimeISO(timezone);
  const minute = local.hour * 60 + local.minute;
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

/**
 * The fee on cashing out `gross`: the fixed part plus `feeBps` of the gross (rounded half up),
 * at least `feeMinimum`.
 */
export function instantFeeOf(settings: InstantPayoutSettings, gross: Money): Money {
  if (gross.amount < 0n) {
    throw new PayoutsDomainError('instant.invalid-amount', 'A cash-out is never negative');
  }
  const share = (gross.amount * BigInt(settings.feeBps) + 5000n) / 10000n;
  const fee = BigInt(settings.feeFixed) + share;
  const floor = BigInt(settings.feeMinimum);
  return money(fee > floor ? fee : floor, gross.currency);
}

const min = (a: Money, b: Money): Money => (compareMoney(a, b) <= 0 ? a : b);
const max0 = (value: Money): Money => (value.amount < 0n ? money(0n, value.currency) : value);

/** What the courier may cash out now, and why not when nothing. */
export interface InstantQuote {
  readonly state: InstantPayoutSettings['state'];
  /** The largest gross allowed now: settled money, the per-cash-out maximum and today's room. */
  readonly available: Money;
  /** The fee on cashing out all of `available`, and what would reach the card. */
  readonly fee: Money;
  readonly net: Money;
  readonly minimum: Money;
  readonly maximum: Money;
  /** Today's room: under the daily cap and the daily count. */
  readonly remainingToday: Money;
  readonly remainingCount: number;
  /** Why no cash-out is possible now; absent when one is. */
  readonly refusal?: InstantRefusal;
  readonly holdReason?: HoldReason;
}

export interface InstantContext {
  readonly settings: InstantPayoutSettings;
  readonly timezone: string;
  readonly currency: string;
  readonly now: Temporal.Instant;
  /** The settled part of the balance: credits older than `settleMinutes`, every debit. */
  readonly settled: Money;
  readonly usage: InstantUsage;
  /** Why the courier cannot be paid at all (an employee, no account, ...), as runs hold lines. */
  readonly holdReason?: HoldReason;
  /** The latest scheduled run's cutoff has passed and its run is not open yet. */
  readonly runPending: boolean;
}

/** The quote of {@link InstantContext}: what may be cashed out now, or why nothing. */
export function quoteInstant(context: InstantContext): InstantQuote {
  const { settings, currency } = context;
  const minor = (value: number) => money(BigInt(value), currency);
  const minimum = minor(settings.minimum);
  const maximum = minor(settings.maximum);
  const remainingToday = max0(subtractMoney(minor(settings.dailyCap), context.usage.gross));
  const remainingCount = Math.max(0, settings.perDay - context.usage.count);
  const available = max0(min(min(context.settled, maximum), remainingToday));
  const fee = available.amount === 0n ? minor(0) : instantFeeOf(settings, available);
  const net = max0(subtractMoney(available, fee));
  const refusal =
    settings.state === 'off'
      ? 'off'
      : context.holdReason !== undefined
        ? 'not-eligible'
        : !withinHours(settings.hours, context.timezone, context.now)
          ? 'closed-hours'
          : context.runPending
            ? 'run-in-progress'
            : remainingCount === 0
              ? 'daily-count'
              : remainingToday.amount === 0n
                ? 'daily-cap'
                : compareMoney(available, minimum) < 0 || available.amount === 0n
                  ? 'below-minimum'
                  : net.amount <= 0n
                    ? 'fee-too-high'
                    : settings.state === 'shadow'
                      ? 'shadow'
                      : undefined;
  return {
    state: settings.state,
    available,
    fee,
    net,
    minimum,
    maximum,
    remainingToday,
    remainingCount,
    ...(refusal === undefined ? {} : { refusal }),
    ...(context.holdReason === undefined ? {} : { holdReason: context.holdReason }),
  };
}

/**
 * Whether `gross` may be cashed out now: the quote's refusal, or the amount's own (below the
 * minimum, above the maximum or what is available today, a fee that takes it all).
 */
export function refusalOfRequest(
  context: InstantContext,
  gross: Money,
): InstantRefusal | undefined {
  const quote = quoteInstant(context);
  if (quote.refusal !== undefined && quote.refusal !== 'below-minimum') return quote.refusal;
  if (gross.currency !== context.currency) {
    throw new PayoutsDomainError(
      'payouts.currency-mismatch',
      'A cash-out is in the Market currency',
    );
  }
  if (compareMoney(gross, quote.minimum) < 0 || gross.amount <= 0n) return 'below-minimum';
  if (compareMoney(gross, quote.maximum) > 0) return 'above-maximum';
  if (compareMoney(gross, quote.remainingToday) > 0) return 'daily-cap';
  if (compareMoney(gross, context.settled) > 0) return 'over-available';
  if (compareMoney(instantFeeOf(context.settings, gross), gross) >= 0) return 'fee-too-high';
  return undefined;
}

/**
 * Splits what reaches the card into its amount before tax and its tax, in the shares of the
 * balance (`balance.tax / balance.total`, rounded toward zero), so a registered courier's GST is
 * paid out with the pay it belongs to.
 */
export function splitNet(
  net: Money,
  balance: Balance,
): { readonly amount: Money; readonly tax: Money } {
  if (balance.total.amount <= 0n || balance.tax.amount <= 0n) {
    return { amount: net, tax: money(0n, net.currency) };
  }
  const tax = money((net.amount * balance.tax.amount) / balance.total.amount, net.currency);
  return { amount: subtractMoney(net, tax), tax };
}

/** A new cash-out, debited and not yet sent. */
export function requestedInstantPayout(input: {
  readonly id: Id<'InstantPayout'>;
  readonly courierId: string;
  readonly key: string;
  readonly sequence: number;
  readonly gross: Money;
  readonly fee: Money;
  readonly netTax: Money;
  readonly destination: string;
  readonly at: Temporal.Instant;
}): InstantPayout {
  const net = subtractMoney(input.gross, input.fee);
  if (net.amount <= 0n || input.fee.amount < 0n) {
    throw new PayoutsDomainError('instant.invalid-amount', 'The fee must leave something to pay');
  }
  if (input.netTax.amount < 0n || compareMoney(input.netTax, net) > 0) {
    throw new PayoutsDomainError('instant.invalid-amount', 'The tax share is part of the net');
  }
  if (!Number.isSafeInteger(input.sequence) || input.sequence < 1) {
    throw new PayoutsDomainError('instant.invalid-sequence', 'A sequence is 1 or more');
  }
  return Object.freeze({
    id: input.id,
    courierId: input.courierId,
    key: input.key,
    sequence: input.sequence,
    gross: input.gross,
    fee: input.fee,
    net,
    netTax: input.netTax,
    destination: input.destination,
    status: 'requested',
    attempts: 0,
    requestedAt: input.at,
    updatedAt: input.at,
    version: 1,
  });
}

function next(
  payout: InstantPayout,
  at: Temporal.Instant,
  change: Partial<InstantPayout>,
): InstantPayout {
  return Object.freeze({ ...payout, ...change, updatedAt: at, version: payout.version + 1 });
}

function requireStatus(payout: InstantPayout, allowed: readonly InstantPayoutStatus[]): void {
  if (!allowed.includes(payout.status)) {
    throw new PayoutsDomainError(
      'payouts.instant-state',
      `A ${payout.status} cash-out cannot change this way`,
    );
  }
}

/** The transfer to the connected account was made: next, the instant payout. */
export function instantTransferred(
  payout: InstantPayout,
  transferId: string,
  at: Temporal.Instant,
): InstantPayout {
  requireStatus(payout, ['requested']);
  return next(payout, at, { status: 'transferred', transferId, attempts: 0 });
}

/** The provider accepted the instant payout to the card. */
export function instantPaidOut(
  payout: InstantPayout,
  providerPayoutId: string,
  at: Temporal.Instant,
): InstantPayout {
  requireStatus(payout, ['transferred']);
  return next(payout, at, { status: 'paid', providerPayoutId, attempts: payout.attempts + 1 });
}

/**
 * The provider refused the current step. For the transfer, a permanent refusal fails the
 * cash-out (both debits must be given back in the same unit); for the instant payout, it leaves
 * the money to the account's normal schedule (`standard`, the fee given back). A transient one
 * waits for a retry; the last of {@link MAX_INSTANT_ATTEMPTS} makes it `unresolved`.
 */
export function instantRefused(
  payout: InstantPayout,
  refusal: { readonly code: string; readonly transient: boolean },
  at: Temporal.Instant,
): InstantPayout {
  requireStatus(payout, ['requested', 'transferred']);
  const attempts = payout.attempts + 1;
  const status: InstantPayoutStatus = !refusal.transient
    ? payout.status === 'requested'
      ? 'failed'
      : 'standard'
    : attempts >= MAX_INSTANT_ATTEMPTS
      ? 'unresolved'
      : payout.status;
  return next(payout, at, { status, attempts, lastErrorCode: refusal.code });
}

/**
 * The provider reports the instant payout failed after it was accepted (the card refused it):
 * the money went back to the connected account and is paid out on its normal schedule, and the
 * fee is given back. A report for a cash-out not `paid` changes nothing (`undefined`).
 */
export function instantReturned(
  payout: InstantPayout,
  providerPayoutId: string,
  at: Temporal.Instant,
): InstantPayout | undefined {
  if (payout.status !== 'paid' || payout.providerPayoutId !== providerPayoutId) return undefined;
  return next(payout, at, { status: 'standard', lastErrorCode: 'provider.payout-failed' });
}

/** Which debits a status gives back: none, the fee, or both. */
export function debitsGivenBack(status: InstantPayoutStatus): 'none' | 'fee' | 'both' {
  return status === 'failed' ? 'both' : status === 'standard' ? 'fee' : 'none';
}

/** The total of a usage plus one more cash-out. */
export function usageWith(usage: InstantUsage, gross: Money): InstantUsage {
  return { count: usage.count + 1, gross: addMoney(usage.gross, gross) };
}
