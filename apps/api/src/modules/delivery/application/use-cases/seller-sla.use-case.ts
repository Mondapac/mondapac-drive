import { err, ok, type PendingEvent } from '@mondapac-drive/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  MarketContext,
  Result,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { BOOKING_CREATE, BOOKING_VIEW, SELLER_VIEW } from '../../contracts/permissions';
import { DELIVERY_ORDER_READY } from '../../domain/events/delivery-events';
import type { ReadyGating, SellerSlaSettings } from '../../domain/market-settings';
import {
  assertReadyOpen,
  offerNotBefore,
  READY_OPEN_STATUSES,
  scorecards,
  weekOf,
  type ScorePeriod,
  type SellerScore,
} from '../../domain/sellers-sla';
import { SELLER_ROW_CAP, sellerWindowStart, type SellerRange } from '../../domain/sellers';
import { ACCESS_DENIED, isAdmin, merchantOf, notFound } from '../deliveries';
import { refusingBrokenRules, type DeliveryFailure } from '../failure';
import type { MarketSettingsProvider } from '../ports';
import type { ReadyRecord, ReadySignalRepository } from '../ready-ports';
import type { SellerReader } from '../seller-ports';

// Package 101: the seller's order-ready signal and the seller scorecard.

export interface ReadySignalDependencies {
  readonly readySignals: ReadySignalRepository;
  readonly markets: MarketSettingsProvider;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly outbox: OutboxWriter;
}

export interface MarkOrderReadyInput {
  readonly deliveryId: Id<'Delivery'>;
}

/** The order's readiness after a signal. */
export interface OrderReadiness {
  readonly deliveryId: Id<'Delivery'>;
  readonly prepMinutes: number | null;
  readonly readyBy: Temporal.Instant | null;
  readonly readyAt: Temporal.Instant;
  /** False when the order had been marked ready before: nothing changed. */
  readonly changed: boolean;
}

/**
 * The seller (through the merchant's API key) says an order is ready for pickup. Recorded once,
 * beside the delivery and outside its version; a repeat answers the first signal unchanged. A
 * signal after the pickup is `ready.too-late`. Writes `delivery.order-ready.v1` (dispatch
 * releases a job that ready gating held). Another merchant's delivery answers 404 as a missing
 * one. Rule `permissions [delivery.booking.create]`.
 */
export class MarkOrderReady extends UseCase<MarkOrderReadyInput, OrderReadiness, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.mark-order-ready',
    rule: { kind: 'permissions', allOf: [BOOKING_CREATE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReadySignalDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: MarkOrderReadyInput,
  ): Promise<Result<OrderReadiness, DeliveryFailure>> {
    const merchantId = merchantOf(context);
    if (merchantId === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const { readySignals, clock, ids, outbox } = this.deps;
    return refusingBrokenRules(() =>
      this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<OrderReadiness, DeliveryFailure>> => {
          const found = await readySignals.find(market, input.deliveryId);
          if (found === undefined || found.merchantId !== merchantId) {
            return err(notFound(input.deliveryId));
          }
          if (found.readyAt !== null) return ok(readinessOf(input.deliveryId, found, false));
          assertReadyOpen(found.status);
          const now = clock.now();
          if (!(await readySignals.markReady(market, input.deliveryId, now, READY_OPEN_STATUSES))) {
            // The pickup or a parallel signal won the race: answer what is stored now.
            const again = await readySignals.find(market, input.deliveryId);
            if (again?.readyAt != null) return ok(readinessOf(input.deliveryId, again, false));
            assertReadyOpen(again?.status ?? 'PICKED_UP');
            return err({
              code: 'delivery.conflict',
              message: 'The order could not be marked ready; retry',
            });
          }
          await outbox.append(context, [
            readyEvent(ids.next<'ReadySignal'>(), input.deliveryId, now),
          ]);
          return ok(readinessOf(input.deliveryId, { ...found, readyAt: now }, true));
        },
      ),
    );
  }
}

function readinessOf(
  deliveryId: Id<'Delivery'>,
  record: ReadyRecord,
  changed: boolean,
): OrderReadiness {
  return {
    deliveryId,
    prepMinutes: record.prepMinutes,
    readyBy: record.readyBy,
    readyAt: record.readyAt!,
    changed,
  };
}

function readyEvent(
  signalId: Id<'ReadySignal'>,
  deliveryId: Id<'Delivery'>,
  at: Temporal.Instant,
): PendingEvent {
  return DELIVERY_ORDER_READY.record({
    aggregateId: signalId,
    aggregateVersion: 1,
    occurredAt: at,
    payload: { signalId, deliveryId, readyAt: at },
  });
}

/** What the panel shows of one delivery's readiness (package 101). */
export interface ReadinessView {
  readonly prepMinutes: number | null;
  readonly readyBy: Temporal.Instant | null;
  readonly readyAt: Temporal.Instant | null;
  readonly gating: ReadyGating;
  /** While gating is on: when the offers may go out; null when at once. */
  readonly offersFrom: Temporal.Instant | null;
}

/**
 * The readiness of one delivery for operators: promised prep, expected ready time, the seller's
 * signal and whether ready gating holds its offers. Rule `permissions [delivery.seller.view]`,
 * admins only.
 */
export class ViewOrderReadiness extends UseCase<
  MarkOrderReadyInput,
  ReadinessView,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-order-readiness',
    rule: { kind: 'permissions', allOf: [SELLER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReadySignalDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: MarkOrderReadyInput,
  ): Promise<Result<ReadinessView, DeliveryFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.readySignals.find(market, input.deliveryId)),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const found = read.value;
    if (found === undefined) return err(notFound(input.deliveryId));
    const sla = this.deps.markets.get(market.marketId).sellers.sla;
    return ok({
      prepMinutes: found.prepMinutes,
      readyBy: found.readyBy,
      readyAt: found.readyAt,
      gating: sla.readyGating,
      offersFrom: offerNotBefore(found, found.mode, sla, this.deps.clock.now()) ?? null,
    });
  }
}

// ---------------------------------------------------------------------------------------------
// The scorecard

export interface ScorecardDependencies {
  readonly sellers: SellerReader;
  readonly markets: MarketSettingsProvider;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
}

/** A scorecard's period: the last 7, 30 or 90 days, or one week (Monday to Sunday). */
export type ScorecardPeriodInput =
  | { readonly kind: 'days'; readonly days: SellerRange }
  | { readonly kind: 'week'; readonly week?: string; readonly weeksAgo?: number };

export interface ScorecardInput {
  readonly period: ScorecardPeriodInput;
  /** One seller only (its key, trimmed, lower case). */
  readonly sellerKey?: string;
}

export interface Scorecard {
  readonly period: ScorePeriod;
  readonly truncated: boolean;
  /** The SLA settings the figures were measured against. */
  readonly sla: SellerSlaSettings;
  readonly latePickupMinutes: number;
  readonly scores: readonly SellerScore[];
}

function periodOf(
  input: ScorecardPeriodInput,
  now: Temporal.Instant,
  timezone: string,
): ScorePeriod {
  if (input.kind === 'week') {
    const day =
      input.week ??
      (input.weeksAgo === undefined
        ? undefined
        : now
            .toZonedDateTimeISO(timezone)
            .toPlainDate()
            .subtract({ weeks: input.weeksAgo })
            .toString());
    return weekOf(day, now, timezone);
  }
  const from = sellerWindowStart(input.days, now, timezone);
  const today = now.toZonedDateTimeISO(timezone).toPlainDate();
  return {
    from,
    to: now,
    firstDay: from.toZonedDateTimeISO(timezone).toPlainDate().toString(),
    lastDay: today.toString(),
  };
}

async function scorecardOf(
  deps: ScorecardDependencies,
  market: MarketContext,
  input: ScorecardInput,
  merchantId?: string,
): Promise<Result<Scorecard, DeliveryFailure>> {
  const settings = deps.markets.get(market.marketId);
  const now = deps.clock.now();
  return refusingBrokenRules(async () => {
    const period = periodOf(input.period, now, settings.timezone);
    return deps.unitOfWork.run(
      market,
      async () => {
        const read = await deps.sellers.bookedSince(market, period.from, {
          limit: SELLER_ROW_CAP,
          until: period.to,
          ...(input.sellerKey === undefined ? {} : { sellerKey: input.sellerKey }),
          ...(merchantId === undefined ? {} : { merchantId }),
        });
        return ok({
          period,
          truncated: read.truncated,
          sla: settings.sellers.sla,
          latePickupMinutes: settings.sellers.latePickupMinutes,
          scores: scorecards(read.bookings, settings, now, input.sellerKey),
        });
      },
      { readOnly: true },
    );
  });
}

/**
 * The seller scorecard for operators: per seller, prep time against the promise, the courier's
 * wait at the pickup, orders not ready, cold-chain breaches at the pickup and the waiting charges
 * of the seller's fault, over the last 7, 30 or 90 days or one week. Reads at most 10 000
 * bookings (`truncated`). Rule `permissions [delivery.seller.view]`, admins only.
 */
export class ViewSellerScorecards extends UseCase<ScorecardInput, Scorecard, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-seller-scorecards',
    rule: { kind: 'permissions', allOf: [SELLER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ScorecardDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ScorecardInput,
  ): Promise<Result<Scorecard, DeliveryFailure>> {
    if (!isAdmin(context)) return Promise.resolve(err(ACCESS_DENIED));
    return scorecardOf(this.deps, context.market, input);
  }
}

/**
 * The weekly seller scorecard of the merchant's own sellers (the marketplace pulls it, JSON or
 * CSV): only bookings of the API key's merchant. Rule `permissions [delivery.booking.view]`.
 */
export class ViewMerchantScorecards extends UseCase<
  { readonly week?: string },
  Scorecard,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-merchant-scorecards',
    rule: { kind: 'permissions', allOf: [BOOKING_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ScorecardDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly week?: string },
  ): Promise<Result<Scorecard, DeliveryFailure>> {
    const merchantId = merchantOf(context);
    if (merchantId === null) return Promise.resolve(err(ACCESS_DENIED));
    return scorecardOf(
      this.deps,
      context.market,
      { period: { kind: 'week', ...(input.week === undefined ? {} : { week: input.week }) } },
      merchantId,
    );
  }
}
