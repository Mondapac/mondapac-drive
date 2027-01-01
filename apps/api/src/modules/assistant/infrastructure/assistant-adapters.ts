import {
  err,
  ok,
  type CallContext,
  type Id,
  type MarketId,
  type Result,
} from '@mondapac-drive/shared-kernel';
import type { MarketConfig } from '../../../platform/market-config/market-config';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { DeliveryTimelineForAi } from '../../delivery';
import type { AssistantFailure } from '../application/failure';
import type {
  AssistantSettings,
  AssistantSettingsProvider,
  DeliveryTimelines,
} from '../application/ports';

/** The `assistant` settings in force and the figures its articles may name. */
export class ConfigAssistantSettings implements AssistantSettingsProvider {
  constructor(private readonly markets: Pick<MarketRegistry, 'get'>) {}

  get(marketId: MarketId): AssistantSettings {
    const market: MarketConfig = this.markets.get(marketId);
    const { payouts, delivery, dispatch, fleet } = market;
    return {
      ...market.assistant,
      facts: {
        payoutCadence: payouts.schedule.cadence,
        payoutWeekday: payouts.schedule.weekday,
        payoutTime: payouts.schedule.time,
        minimumPayout: payouts.minimumPayout,
        waitingFreeMinutes: payouts.earnings.waiting.freeMinutes,
        waitingPerMinute: payouts.earnings.waiting.perMinute,
        waitingMaxPaidMinutes: payouts.earnings.waiting.maxPaidMinutes,
        offerTimeoutSeconds: dispatch.offerTimeoutSeconds,
        maxPinAttempts: delivery.proofOfDelivery.maxPinAttempts,
        chilledMaxCelsius: delivery.coldChain.chilled.maxCelsius,
        frozenMaxCelsius: delivery.coldChain.frozen.maxCelsius,
        supportPhone: fleet.courierApp.supportPhone,
        currency: market.settlementCurrency,
        defaultLocale: market.defaultLocale,
      },
    };
  }
}

/** Delivery's allow-listed timeline, through its gated use case. */
export class DeliveryModuleTimelines implements DeliveryTimelines {
  constructor(private readonly timeline: Pick<DeliveryTimelineForAi, 'execute'>) {}

  async of(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<Result<string, AssistantFailure>> {
    const read = await this.timeline.execute(context, { deliveryId });
    if (read.ok) return ok(read.value.input);
    const { error } = read;
    return err({ code: error.code, message: 'message' in error ? error.message : error.code });
  }
}
