import type { CallContext, Id, MarketId, Temporal } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import type { DriverReferralFacts } from '../../agents';
import type { DeliveryReportView } from '../../delivery';
import type { ShiftCoverage } from '../../fleet';
import type { DemandForecastReader } from '../../forecasting';
import type { DriverEarnings } from '../../payouts';
import type {
  IncentivesConfiguration,
  IncentivesSettingsProvider,
  OutsideReads,
  PayRead,
} from '../application/ports';

/** {@link IncentivesSettingsProvider} over the Market configuration (with its settings). */
export class ConfigIncentivesSettings implements IncentivesSettingsProvider {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly areas: ServiceAreaDirectory,
  ) {}

  get(marketId: MarketId): IncentivesConfiguration {
    const market = this.markets.get(marketId);
    return {
      timeZone: market.timezone,
      currency: market.settlementCurrency,
      settings: market.incentives,
      areas: this.areas
        .areasOf(marketId)
        .map((area) => ({ code: area.code, boundary: area.boundary ?? null })),
    };
  }
}

/**
 * {@link OutsideReads} over the facades of delivery (report facts), payouts (a delivery's pay),
 * agents (referral starts), fleet (contractor or not) and forecasting (the demand outlook).
 * Each is a `system` read in this process; the calling use case is the gate.
 */
export class FacadeOutsideReads implements OutsideReads {
  constructor(
    private readonly deliveries: DeliveryReportView,
    private readonly earnings: DriverEarnings,
    private readonly referrals: DriverReferralFacts,
    private readonly coverage: ShiftCoverage,
    private readonly forecast: DemandForecastReader,
  ) {}

  async areaOf(context: CallContext, deliveryId: string): Promise<string | undefined> {
    const read = await this.deliveries.forReport(context, deliveryId as Id<'Delivery'>);
    return read?.serviceAreaCode;
  }

  async payOf(context: CallContext, deliveryId: string): Promise<PayRead> {
    const pay = await this.earnings.payOf(context, deliveryId);
    if (pay.status === 'paid') return { status: 'paid', earningMinor: pay.earning.amount };
    return pay;
  }

  referralStarts(
    context: CallContext,
    courierIds: readonly string[],
  ): Promise<ReadonlyMap<string, Temporal.Instant>> {
    return courierIds.length === 0
      ? Promise.resolve(new Map())
      : this.referrals.startsOf(context, courierIds);
  }

  isContractor(context: CallContext, accountId: string): Promise<boolean> {
    return this.coverage.mayTakeOpenShift(context, accountId);
  }

  async demandOutlook(context: CallContext) {
    const outlook = await this.forecast.outlook(context);
    return { on: outlook.state === 'on', slots: outlook.slots };
  }
}
