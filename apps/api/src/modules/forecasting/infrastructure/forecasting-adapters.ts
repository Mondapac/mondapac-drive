import type { CallContext, Id, MarketId, Temporal } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import type { DeliveryReportView } from '../../delivery';
import type { ShiftCoverage } from '../../fleet';
import type {
  BookedDelivery,
  DeliveryDemandReads,
  FleetCoverage,
  ForecastingConfiguration,
  ForecastingSettingsProvider,
  PlannedSpan,
} from '../application/ports';

/**
 * {@link DeliveryDemandReads} over delivery's system read for reports (rule `system`): the
 * booking's area, mode and time only.
 */
export class DeliveryDemand implements DeliveryDemandReads {
  constructor(private readonly view: DeliveryReportView) {}

  async read(context: CallContext, deliveryId: string): Promise<BookedDelivery | undefined> {
    const read = await this.view.forReport(context, deliveryId as Id<'Delivery'>);
    if (read === undefined) return undefined;
    return {
      serviceAreaCode: read.serviceAreaCode,
      mode: read.mode,
      bookedAt: read.bookedAt,
      cancelled: read.status === 'CANCELLED',
    };
  }
}

/** {@link FleetCoverage} over fleet's in-process facade. */
export class FleetShiftCoverage implements FleetCoverage {
  constructor(private readonly coverage: ShiftCoverage) {}

  plannedSpans(
    context: CallContext,
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): Promise<readonly PlannedSpan[]> {
    return this.coverage.plannedSpans(context, from, to);
  }

  mayTakeOpenShift(context: CallContext, accountId: string): Promise<boolean> {
    return this.coverage.mayTakeOpenShift(context, accountId);
  }

  openShiftCandidates(
    context: CallContext,
    serviceAreaCode: string,
    limit: number,
  ): Promise<readonly string[]> {
    return this.coverage.openShiftCandidates(context, serviceAreaCode, limit);
  }
}

/** {@link ForecastingSettingsProvider} over the Market configuration (with its settings). */
export class ConfigForecastingSettings implements ForecastingSettingsProvider {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly areas: ServiceAreaDirectory,
  ) {}

  get(marketId: MarketId): ForecastingConfiguration {
    const market = this.markets.get(marketId);
    // Incentives' tiers (handoff 98) give earlier open-shift booking only while it is on.
    const { incentives } = market;
    const tiersOn = incentives.state === 'on' && incentives.tiers.enabled;
    return {
      timeZone: market.timezone,
      earlyBookingMinutes: tiersOn
        ? incentives.tiers.levels.map((level) => level.earlyBookingMinutes)
        : [],
      settings: market.forecasting,
      serviceAreaCodes: this.areas.areasOf(marketId).map((area) => area.code),
    };
  }
}
