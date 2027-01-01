import {
  addMoney,
  err,
  money,
  ok,
  Temporal,
  type CallContext,
  type Money,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { EARNINGS_VIEW } from '../../contracts/permissions';
import type { LedgerEntry } from '../../domain/ledger';
import {
  statementPeriod,
  statementTotals,
  statementView,
  type StatementPeriod,
  type StatementPeriodKind,
  type StatementTotals,
} from '../../domain/statement';
import { courierOf } from '../callers';
import type { PayoutsDependencies } from '../dependencies';
import { ACCESS_DENIED, refusingBrokenRules, type PayoutsFailure } from '../failure';
import type { StatementDelivery } from '../ports';

/** The most ledger entries and deliveries one statement reads; past that it says truncated. */
export const STATEMENT_MAX_ROWS = 20_000;

export interface StatementQuery {
  readonly period: StatementPeriodKind;
  /** A local day inside the period; today when absent. */
  readonly day?: Temporal.PlainDate;
}

/** One month of a yearly statement: gross pay before tax, its tax, and deliveries. */
export interface StatementMonth {
  readonly month: string;
  readonly gross: Money;
  readonly tax: Money;
  readonly deliveries: number;
}

export interface CourierStatement {
  readonly period: StatementPeriod;
  readonly view: 'contractor' | 'employee';
  readonly currency: string;
  readonly totals: StatementTotals;
  readonly deliveries: number;
  /** The week's deliveries, each with its pay (a week only). */
  readonly deliveryLines: readonly StatementDelivery[];
  /** The year by month (a year only). */
  readonly months: readonly StatementMonth[];
  /** More rows than one statement reads: the totals are incomplete. */
  readonly truncated: boolean;
}

/**
 * The signed-in courier's statement of a week or a tax year, for tax returns: delivery pay,
 * tips, adjustments, reversals, gross pay and the tax (AU: GST) on it, cash-out fees and what was
 * paid out; a week lists its deliveries with their pay, a year its months. An employee's
 * statement (`view: employee`) holds deliveries and tips only: wages come through payroll. A
 * period not yet over is the statement so far. Rule `permissions [payouts.earnings.view]`,
 * couriers only: the courier is the session's.
 */
export class GetCourierStatement extends UseCase<StatementQuery, CourierStatement, PayoutsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'payouts.courier-statement',
    rule: { kind: 'permissions', allOf: [EARNINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    query: StatementQuery,
  ): Promise<Result<CourierStatement, PayoutsFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { market } = context;
    const { ledger, payees, unitOfWork, clock } = this.deps;
    const settings = this.deps.settings.get(market.marketId);
    const payee = (await payees.payees(context, [courierId])).get(courierId);
    const view = statementView(payee?.engagement ?? 'contractor');
    return refusingBrokenRules(async () => {
      const day = query.day ?? clock.now().toZonedDateTimeISO(settings.timezone).toPlainDate();
      const period = statementPeriod(
        query.period,
        day,
        settings.timezone,
        settings.statements.taxYearStartMonth,
      );
      return unitOfWork.run(
        market,
        async () => {
          const entries = await ledger.entriesBetween(
            market,
            courierId,
            period.from,
            period.to,
            STATEMENT_MAX_ROWS,
          );
          const delivered = await ledger.deliveriesBetween(
            market,
            courierId,
            period.from,
            period.to,
            STATEMENT_MAX_ROWS,
          );
          const truncated =
            entries.length > STATEMENT_MAX_ROWS || delivered.length > STATEMENT_MAX_ROWS;
          const kept = entries.slice(0, STATEMENT_MAX_ROWS);
          const deliveries = delivered.slice(0, STATEMENT_MAX_ROWS);
          return ok({
            period,
            view,
            currency: settings.currency,
            totals: statementTotals(kept, settings.currency),
            deliveries: deliveries.length,
            deliveryLines: period.kind === 'week' ? deliveries : [],
            months:
              period.kind === 'year'
                ? monthsOf(period, kept, deliveries, settings.timezone, settings.currency)
                : [],
            truncated,
          });
        },
        { readOnly: true },
      );
    });
  }
}

function monthsOf(
  period: StatementPeriod,
  entries: readonly LedgerEntry[],
  deliveries: readonly StatementDelivery[],
  timezone: string,
  currency: string,
): StatementMonth[] {
  const zero = money(0n, currency);
  const months = new Map<string, { gross: Money; tax: Money; deliveries: number }>();
  for (let day = period.firstDay; Temporal.PlainDate.compare(day, period.endDay) < 0;) {
    months.set(day.toPlainYearMonth().toString(), { gross: zero, tax: zero, deliveries: 0 });
    day = day.add({ months: 1 });
  }
  const monthOf = (at: Temporal.Instant) =>
    at.toZonedDateTimeISO(timezone).toPlainDate().toPlainYearMonth().toString();
  for (const entry of entries) {
    // Pay only: a run's or a cash-out's own entries carry its id.
    if (entry.payoutLineId !== undefined || entry.kind === 'fee') continue;
    const month = months.get(monthOf(entry.occurredAt));
    if (month === undefined) continue;
    month.gross = addMoney(month.gross, entry.amount);
    month.tax = addMoney(month.tax, entry.tax);
  }
  for (const delivery of deliveries) {
    const month = months.get(monthOf(delivery.deliveredAt));
    if (month !== undefined) month.deliveries += 1;
  }
  return [...months].map(([month, totals]) => ({ month, ...totals }));
}

export interface DeliveryPayQuery {
  readonly deliveryId: string;
}

/** What one delivery paid the courier, part by part, and what came after it (tips, reversals). */
export interface DeliveryPay {
  readonly delivery: StatementDelivery;
  /** The tax (AU: GST) on the delivery's pay, for a registered contractor. */
  readonly tax: Money;
  readonly tip: Money;
  /** Taken back later (the delivery was reversed), before tax; zero or negative. */
  readonly reversed: Money;
  /** What the delivery added to the balance: pay, tax, tip and reversals together. */
  readonly total: Money;
}

/**
 * What one of the signed-in courier's deliveries paid them, part by part (base, distance, cold
 * chain, waiting, boost), with its tax, tip and anything reversed. 404 `payouts.delivery-not-found`
 * for a delivery not recorded as this courier's. Rule `permissions [payouts.earnings.view]`,
 * couriers only.
 */
export class GetDeliveryPay extends UseCase<DeliveryPayQuery, DeliveryPay, PayoutsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'payouts.delivery-pay',
    rule: { kind: 'permissions', allOf: [EARNINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    query: DeliveryPayQuery,
  ): Promise<Result<DeliveryPay, PayoutsFailure>> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { market } = context;
    const { ledger, unitOfWork } = this.deps;
    return unitOfWork.run<DeliveryPay, PayoutsFailure>(
      market,
      async () => {
        const delivery = await ledger.deliveryOf(market, courierId, query.deliveryId);
        if (delivery === undefined) {
          return err({ code: 'payouts.delivery-not-found', message: 'No such delivery of yours' });
        }
        const currency = delivery.earning.total.currency;
        const zero = money(0n, currency);
        let tax = zero;
        let tip = zero;
        let reversed = zero;
        let total = zero;
        for (const entry of await ledger.entriesOfDelivery(market, query.deliveryId)) {
          if (entry.courierId !== courierId || entry.payoutLineId !== undefined) continue;
          total = addMoney(total, addMoney(entry.amount, entry.tax));
          if (entry.kind === 'earning') tax = addMoney(tax, entry.tax);
          else if (entry.kind === 'tip') tip = addMoney(tip, addMoney(entry.amount, entry.tax));
          else if (entry.kind === 'reversal') reversed = addMoney(reversed, entry.amount);
        }
        return ok({ delivery, tax, tip, reversed, total });
      },
      { readOnly: true },
    );
  }
}
