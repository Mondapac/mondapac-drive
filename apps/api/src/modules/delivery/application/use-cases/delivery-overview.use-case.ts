import {
  err,
  ok,
  type CallContext,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import type { Clock } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { DELIVERY_VIEW } from '../../contracts/permissions';
import {
  bookingSeries,
  busiest,
  onTimeByDay,
  overviewFigures,
  overviewPeriod,
  overviewReadFrom,
  type OnTimeDay,
  type OverviewFigures,
  type OverviewGroupRow,
  type OverviewPeriod,
  type OverviewRange,
  type OverviewSeries,
  type ServiceLevel,
} from '../../domain/overview';
import { ACCESS_DENIED, isAdmin } from '../deliveries';
import type { DeliveryFailure } from '../failure';
import type { DeliveryOverviewReader, LiveDeliveryCounts } from '../overview-ports';
import type { MarketSettingsProvider } from '../ports';

export interface DeliveryOverviewInput {
  readonly range: OverviewRange;
}

export interface DeliveryOverview {
  readonly range: OverviewRange;
  readonly timezone: string;
  readonly currency: string;
  readonly serviceLevel: ServiceLevel;
  readonly period: OverviewPeriod;
  readonly current: OverviewFigures;
  readonly previous: OverviewFigures;
  readonly bookings: OverviewSeries;
  readonly onTime: readonly OnTimeDay[];
  readonly live: LiveDeliveryCounts;
  readonly sellers: readonly OverviewGroupRow[];
  readonly areas: readonly OverviewGroupRow[];
  readonly suburbs: readonly OverviewGroupRow[];
  readonly generatedAt: Temporal.Instant;
}

export interface DeliveryOverviewDependencies {
  readonly overview: DeliveryOverviewReader;
  readonly markets: MarketSettingsProvider;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
}

/**
 * The operations dashboard of the Market (package 72): bookings, on-time rate, pickup and
 * drop-off times, failures, cold-chain breaches and fees of a period against the period before,
 * by hour or day in the Market's zone; live counts; the busiest sellers, areas and suburbs.
 * Rule `permissions [delivery.delivery.view]`. Figures only: no address, no recipient.
 */
export class ViewDeliveryOverview extends UseCase<
  DeliveryOverviewInput,
  DeliveryOverview,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-overview',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryOverviewDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DeliveryOverviewInput,
  ): Promise<Result<DeliveryOverview, DeliveryFailure>> {
    if (!isAdmin(context)) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const settings = this.deps.markets.get(market.marketId);
    const zone = settings.timezone;
    const level = settings.serviceLevel;
    const now = this.deps.clock.now();
    const period = overviewPeriod(input.range, now, zone);
    // A scheduled delivery is booked up to maxDaysAhead before it is delivered.
    const since = overviewReadFrom(period, now, zone).subtract({
      hours: settings.scheduling.maxDaysAhead * 24,
    });
    return this.deps.unitOfWork.run(
      market,
      async () => {
        const [rows, live] = await Promise.all([
          this.deps.overview.bookedSince(market, since),
          this.deps.overview.liveCounts(market),
        ]);
        const top = (key: Parameters<typeof busiest>[4]) =>
          busiest(rows, period.from, period.to, level, key);
        return ok({
          range: input.range,
          timezone: zone,
          currency: settings.currency,
          serviceLevel: level,
          period,
          current: overviewFigures(rows, period.from, period.to, level),
          previous: overviewFigures(rows, period.previousFrom, period.previousTo, level),
          bookings: bookingSeries(rows, period, zone),
          onTime: onTimeByDay(rows, period, now, zone, level),
          live,
          sellers: top((d) => d.sellerName),
          areas: top((d) => d.serviceAreaCode),
          suburbs: top((d) => d.dropoffSuburb),
          generatedAt: now,
        });
      },
      { readOnly: true },
    );
  }
}
