import type { CallContext, Id, MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ServiceAreaDirectory } from '../../../platform/market-config/service-area-directory';
import type { DeliveryReportView } from '../../delivery';
import type { DeliveryCourierCost } from '../../payouts';
import type {
  CourierCosts,
  DeliveryFacts,
  ReportSettings,
  ReportSettingsProvider,
} from '../application/ports';
import type { DeliveryFact } from '../domain/report-facts';

/** {@link DeliveryFacts} over delivery's system read (rule `system`). */
export class DeliveryReportFacts implements DeliveryFacts {
  constructor(private readonly view: DeliveryReportView) {}

  async read(
    context: CallContext,
    deliveryId: string,
  ): Promise<Omit<DeliveryFact, 'cancelReason'> | undefined> {
    const read = await this.view.forReport(context, deliveryId as Id<'Delivery'>);
    if (read === undefined) return undefined;
    return {
      deliveryId,
      deliveryVersion: read.version,
      number: read.number,
      merchantId: read.merchantId,
      sellerName: read.sellerName,
      serviceAreaCode: read.serviceAreaCode,
      dropoffSuburb: read.dropoffSuburb,
      mode: read.mode,
      temperature: read.temperature,
      vehicle: read.vehicle,
      bookedAt: read.bookedAt,
      windowEnd: read.windowEnd,
      status: read.status,
      courierId: read.courierId,
      dispatchOpenedAt: read.dispatchOpenedAt,
      assignedAt: read.assignedAt,
      pickedUpAt: read.pickedUpAt,
      deliveredAt: read.deliveredAt,
      failedAt: read.failedAt,
      cancelledAt: read.cancelledAt,
      failureReason: read.failureReason,
      coldBreach: read.coldBreach,
      feeMinor: read.feeMinor,
      currency: read.currency,
    };
  }
}

/** {@link CourierCosts} over payouts' system read (rule `system`). */
export class PayoutsCourierCosts implements CourierCosts {
  constructor(private readonly cost: DeliveryCourierCost) {}

  async read(context: CallContext, deliveryId: string) {
    const found = await this.cost.costOf(context, deliveryId);
    return found === undefined
      ? undefined
      : { amountMinor: Number(found.amount), currency: found.currency };
  }
}

/** {@link ReportSettingsProvider} over the Market configuration and its service areas. */
export class ConfigReportSettings implements ReportSettingsProvider {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly areas: ServiceAreaDirectory,
  ) {}

  get(marketId: MarketId): ReportSettings {
    const market = this.markets.get(marketId);
    return {
      timezone: market.timezone,
      currency: market.defaultCurrency,
      serviceLevel: market.delivery.serviceLevel,
      maxDaysAhead: market.delivery.scheduling.maxDaysAhead,
      serviceAreaCodes: this.areas.areasOf(marketId).map((area) => area.code),
    };
  }
}
