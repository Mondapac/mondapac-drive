import { Logger } from '@nestjs/common';
import {
  err,
  money,
  ok,
  type CallContext,
  type Id,
  type MarketContext,
  type Money,
  type Result,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import { EARNINGS_VIEW, INSTANT_REQUEST } from '../../contracts/permissions';
import { instantRequestedAudit } from '../../domain/audit-actions';
import { PayoutsDomainError } from '../../domain/errors';
import {
  debitsGivenBack,
  instantFeeOf,
  instantPaidOut,
  instantRefused,
  instantTransferred,
  quoteInstant,
  refusalOfRequest,
  requestedInstantPayout,
  splitNet,
  type InstantContext,
  type InstantPayout,
  type InstantQuote,
  type InstantRefusal,
} from '../../domain/instant-payout';
import { instantDebitEntries, reversalOf, type ReversalReason } from '../../domain/ledger';
import { holdReasonOf, type PayoutAccount } from '../../domain/payout-run';
import { earningPeriods, latestCutoff } from '../../domain/payout-schedule';
import type { MarketPayoutSettings } from '../../domain/payout-settings';
import { courierOf, isSystem } from '../callers';
import type { PayoutsDependencies } from '../dependencies';
import { ACCESS_DENIED, refusingBrokenRules, type PayoutsFailure } from '../failure';

/** How many recent cash-outs the quote lists. */
export const RECENT_INSTANT_PAYOUTS = 10;
/** Cash-outs the job sends per tick, and how long it leaves a new one to its own request. */
export const INSTANT_BATCH = 50;
export const INSTANT_GRACE_SECONDS = 60;

const KEY = /^[A-Za-z0-9._:-]{8,100}$/;

/** The refusal of a cash-out, as the API answers it. */
export function instantRefusal(reason: InstantRefusal): PayoutsFailure {
  return { code: `payouts.instant-${reason}`, message: `No cash-out now: ${reason}` };
}

/** What the quote and a request read: the rules, the courier's standing and today's use. */
interface Standing {
  readonly context: InstantContext;
  readonly account?: PayoutAccount;
}

/**
 * The courier's standing for a cash-out, read in the caller's unit (`payee` was read before it,
 * outside any unit): the account, the settled balance, today's cash-outs and whether the latest
 * scheduled run has opened. A cash-out between a run's cutoff and its opening is refused: the
 * run pays the balance at its cutoff, which the cash-out would also take.
 */
/** Cash-outs are refused from this many minutes before a weekly cutoff until its run opens. */
export const INSTANT_CUTOFF_GUARD_MINUTES = 5;

async function standingOf(
  deps: PayoutsDependencies,
  market: MarketContext,
  settings: MarketPayoutSettings,
  courierId: string,
  payee: Parameters<typeof holdReasonOf>[1],
): Promise<Standing> {
  const { ledger, instants, accounts, runs, clock } = deps;
  const now = clock.now();
  const account = await accounts.find(market, courierId);
  const settledBefore = now.subtract({ minutes: settings.instant.settleMinutes });
  const settled = await ledger.settledBalanceOf(
    market,
    courierId,
    settledBefore,
    settings.currency,
  );
  const usage = await instants.usageSince(
    market,
    courierId,
    earningPeriods(settings.timezone, now).dayStart,
    settings.currency,
  );
  const cutoff = latestCutoff(settings.schedule, settings.timezone, now);
  // A cutoff in the next few minutes counts as reached (Hassan M1): a cash-out that commits
  // just before a cutoff could otherwise be read by neither the run nor its own balance check.
  const soon = latestCutoff(
    settings.schedule,
    settings.timezone,
    now.add({ minutes: INSTANT_CUTOFF_GUARD_MINUTES }),
  );
  const runPending =
    Temporal.Instant.compare(soon, cutoff) > 0 ||
    (await runs.findRunByCutoff(market, cutoff)) === undefined;
  const holdReason = holdReasonOf(settings, payee, account);
  return {
    context: {
      settings: settings.instant,
      timezone: settings.timezone,
      currency: settings.currency,
      now,
      settled: settled.total,
      usage,
      runPending,
      ...(holdReason === undefined ? {} : { holdReason }),
    },
    ...(account === undefined ? {} : { account }),
  };
}

export interface InstantOverview {
  readonly quote: InstantQuote;
  readonly recent: readonly InstantPayout[];
}

/**
 * What the signed-in courier may cash out now (the most, its fee and what reaches the card, the
 * limits and today's room), or why nothing, and their latest cash-outs. Rule `permissions
 * [payouts.earnings.view]`, couriers only: the courier is the session's.
 */
export class QuoteInstantPayout extends UseCase<
  Record<string, never>,
  InstantOverview,
  PayoutsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payouts.quote-instant-payout',
    rule: { kind: 'permissions', allOf: [EARNINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<InstantOverview, PayoutsFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { market } = context;
    const settings = this.deps.settings.get(market.marketId);
    const payee = (await this.deps.payees.payees(context, [courierId])).get(courierId);
    return refusingBrokenRules(() =>
      this.deps.unitOfWork.run(
        market,
        async () => {
          const standing = await standingOf(this.deps, market, settings, courierId, payee);
          const recent = await this.deps.instants.recent(market, courierId, RECENT_INSTANT_PAYOUTS);
          return ok({ quote: quoteInstant(standing.context), recent });
        },
        { readOnly: true },
      ),
    );
  }
}

export interface InstantRequest {
  /** The gross: what leaves the balance, the fee included. */
  readonly amount: Money;
  /** The courier app's idempotency key, one per tap. */
  readonly key: string;
}

export interface RequestedInstant {
  /** False when the key was used before: that cash-out is answered and nothing changed. */
  readonly recorded: boolean;
  readonly payout: InstantPayout;
}

/**
 * Cashes out `amount` of the signed-in courier's settled earnings now. In one unit: the key is
 * checked (the same key answers the same cash-out; another amount under it is 409
 * `payouts.key-reused`), the courier's standing is read again and every limit checked, the
 * cash-out is stored under the courier's next sequence (two asked at once: the second is 409
 * `payouts.instant-busy`, never both debited), the gross is debited (the fee and the rest) and
 * the request audited. Then, outside the unit, the transfer and the instant payout are sent;
 * whatever they answer, the cash-out is stored and the job finishes or retries it. Rule
 * `permissions [payouts.instant.request]`, couriers only.
 */
export class RequestInstantPayout extends UseCase<
  InstantRequest,
  RequestedInstant,
  PayoutsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payouts.request-instant-payout',
    rule: { kind: 'permissions', allOf: [INSTANT_REQUEST.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    request: InstantRequest,
  ): Promise<Result<RequestedInstant, PayoutsFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    if (!KEY.test(request.key)) {
      return err({
        code: 'payouts.invalid-key',
        message: 'An idempotency key is 8 to 100 letters, digits or ._:-',
      });
    }
    const { market } = context;
    const { instants, ledger, audit, unitOfWork, clock, ids, gateway } = this.deps;
    const settings = this.deps.settings.get(market.marketId);
    const payee = (await this.deps.payees.payees(context, [courierId])).get(courierId);

    const stored = await refusingBrokenRules(() =>
      unitOfWork.run<RequestedInstant, PayoutsFailure>(market, async () => {
        const earlier = await instants.findByKey(market, courierId, request.key);
        if (earlier !== undefined) {
          return earlier.gross.amount === request.amount.amount &&
            earlier.gross.currency === request.amount.currency
            ? ok({ recorded: false, payout: earlier })
            : err({
                code: 'payouts.key-reused',
                message: 'This idempotency key was used for another cash-out',
              });
        }
        if (!gateway.enabled) {
          return err({
            code: 'payouts.provider-unavailable',
            message: 'No payment provider is configured',
          });
        }
        // The sequence first: a tap that reads it after another's commit reads that commit's
        // debits too (read committed); two that read it before either commits cannot both
        // insert, so two cash-outs never draw on the same balance.
        const sequence = (await instants.lastSequence(market, courierId)) + 1;
        const standing = await standingOf(this.deps, market, settings, courierId, payee);
        if (request.amount.currency !== settings.currency) {
          throw new PayoutsDomainError(
            'payouts.currency-mismatch',
            `Cash-outs in this Market are in ${settings.currency}`,
          );
        }
        const refusal = refusalOfRequest(standing.context, request.amount);
        if (refusal !== undefined) return err(instantRefusal(refusal));
        const account = standing.account!;
        const now = clock.now();
        const fee = instantFeeOf(settings.instant, request.amount);
        const balance = await ledger.balanceOf(market, courierId, settings.currency);
        const net = money(request.amount.amount - fee.amount, fee.currency);
        const split = splitNet(net, balance);
        const payout = requestedInstantPayout({
          id: ids.next<'InstantPayout'>(),
          courierId,
          key: request.key,
          sequence,
          gross: request.amount,
          fee,
          netTax: split.tax,
          destination: account.providerAccountId,
          at: now,
        });
        if (!(await instants.insert(market, payout))) {
          return err({
            code: 'payouts.instant-busy',
            message: 'Another cash-out is being made; try again',
          });
        }
        await ledger.append(
          market,
          instantDebitEntries({
            ids: [ids.next<'LedgerEntry'>(), ids.next<'LedgerEntry'>()],
            courierId,
            instantPayoutId: payout.id,
            net: split,
            fee,
            occurredAt: now,
            recordedAt: now,
          }),
        );
        await audit.record(
          context,
          instantRequestedAudit.entry(courierId as Id, {
            after: { instantPayoutId: payout.id, gross: payout.gross, fee: payout.fee },
          }),
        );
        return ok({ recorded: true, payout });
      }),
    );
    if (!stored.ok || !stored.value.recorded) return stored;
    // Sent at once; a failure here leaves the cash-out to the job (it is stored and debited).
    const sent = await sendInstant(this.deps, context, stored.value.payout).catch(
      () => stored.value.payout,
    );
    return ok({ recorded: true, payout: sent });
  }
}

/** One instant step's call and its outcome, recorded in its own unit. */
async function sendInstant(
  deps: PayoutsDependencies,
  context: CallContext,
  payout: InstantPayout,
): Promise<InstantPayout> {
  let current = payout;
  // At most two steps: the transfer, then the instant payout.
  for (let step = 0; step < 2; step += 1) {
    if (current.status !== 'requested' && current.status !== 'transferred') return current;
    const next = await sendStep(deps, context, current);
    // A step that did not move on (a transient refusal, a step another caller made) waits.
    if (next === undefined || next.status === current.status) return next ?? current;
    current = next;
  }
  return current;
}

async function sendStep(
  deps: PayoutsDependencies,
  context: CallContext,
  payout: InstantPayout,
): Promise<InstantPayout | undefined> {
  const { market } = context;
  const { gateway, accounts, instants, ledger, unitOfWork, clock, ids } = deps;
  if (!gateway.enabled) return payout;
  const metadata = { marketId: market.marketId, instantPayoutId: payout.id };
  let answer: Awaited<ReturnType<typeof gateway.createTransfer>> | undefined;
  let paid: Awaited<ReturnType<typeof gateway.createInstantPayout>> | undefined;
  if (payout.status === 'requested') {
    // The account as it is now (as runs do, L5): one that can no longer be paid out fails the
    // cash-out before any money moves.
    const account = await unitOfWork.run(
      market,
      async () => ok(await accounts.find(market, payout.courierId)),
      { readOnly: true },
    );
    if (!account.ok) return payout;
    // A retry always asks the provider again under the same key (Hassan M2): an earlier attempt
    // may have made the transfer without an answer, so a local refusal could pay twice.
    const payable =
      payout.attempts > 0 ||
      (account.value?.payoutsEnabled === true &&
        account.value.providerAccountId === payout.destination);
    answer = payable
      ? await gateway.createTransfer({
          amount: payout.net,
          destination: payout.destination,
          idempotencyKey: `instant-transfer-${payout.id}`,
          metadata,
        })
      : err({ code: 'payouts.account-not-payable', transient: false });
  } else {
    paid = await gateway.createInstantPayout({
      account: payout.destination,
      amount: payout.net,
      idempotencyKey: `instant-payout-${payout.id}`,
      metadata,
    });
  }
  const recorded = await unitOfWork.run<InstantPayout, PayoutsFailure>(market, async () => {
    const stored = await instants.find(market, payout.id);
    // Another tick or the request recorded this step first: the same key answered the same.
    if (stored === undefined || stored.version !== payout.version) return ok(stored ?? payout);
    const now = clock.now();
    const next =
      answer !== undefined
        ? answer.ok
          ? instantTransferred(stored, answer.value.transferId, now)
          : instantRefused(stored, answer.error, now)
        : paid!.ok
          ? instantPaidOut(stored, paid!.value.payoutId, now)
          : instantRefused(stored, paid!.error, now);
    await instants.update(market, next);
    const giveBack = stored.status === next.status ? 'none' : debitsGivenBack(next.status);
    if (giveBack !== 'none') {
      const references: [string, ReversalReason][] = [[`fee:${next.id}`, 'instant-fee-refund']];
      if (giveBack === 'both') references.push([`instant:${next.id}`, 'instant-failed']);
      const reversals = [];
      for (const [reference, reason] of references) {
        const debit = await ledger.findByReference(market, reference);
        if (debit === undefined) continue;
        reversals.push(
          reversalOf(debit, {
            id: ids.next<'LedgerEntry'>(),
            reference: `reversal:${debit.id}`,
            reason,
            occurredAt: now,
            recordedAt: now,
          }),
        );
      }
      await ledger.append(market, reversals);
    }
    return ok(next);
  });
  return recorded.ok ? recorded.value : payout;
}

export interface InstantTick {
  readonly sent: number;
  readonly paid: number;
  readonly standard: number;
  readonly failed: number;
  readonly unresolved: number;
}

/**
 * The cash-out job's tick: finishes cash-outs their request did not (a lost answer, a transient
 * refusal, a crash between steps), each with the same idempotency keys, so nothing is paid
 * twice. A stale write (two ticks at once) skips that cash-out until the next tick. Rule
 * `system`.
 */
export class SendInstantPayouts extends UseCase<
  Record<string, never>,
  InstantTick,
  PayoutsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payouts.send-instant-payouts',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('InstantPayouts');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<InstantTick, PayoutsFailure>> {
    if (!isSystem(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const { instants, unitOfWork, clock, gateway } = this.deps;
    const tally = { sent: 0, paid: 0, standard: 0, failed: 0, unresolved: 0 };
    if (!gateway.enabled) return ok(tally);
    const before = clock.now().subtract({ seconds: INSTANT_GRACE_SECONDS });
    const due = await unitOfWork.run(
      market,
      async () => ok(await instants.unsent(market, before, INSTANT_BATCH)),
      { readOnly: true },
    );
    if (!due.ok) return due;
    for (const payout of due.value) {
      let done: InstantPayout;
      try {
        done = await sendInstant(this.deps, context, payout);
      } catch (error) {
        if (error instanceof StaleAggregateError) continue;
        throw error;
      }
      tally.sent += 1;
      if (done.status === 'paid') tally.paid += 1;
      else if (done.status === 'standard') tally.standard += 1;
      else if (done.status === 'failed') tally.failed += 1;
      else if (done.status === 'unresolved') {
        tally.unresolved += 1;
        this.#logger.warn({
          msg: 'payouts.instant-unresolved',
          marketId: market.marketId,
          instantPayoutId: done.id,
          code: done.lastErrorCode,
        });
      }
    }
    return ok(tally);
  }
}
