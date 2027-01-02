import { ok, type CallContext, type Id, type MarketId } from '@mondapac-drive/shared-kernel';
import type { DeliveryCreditRoom } from '../../billing';
import type { DeliveryIncidentFacts } from '../../delivery';
import type { RecordAdjustment } from '../../payouts';
import type { DeliveryVolumes } from '../../reporting';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type {
  CourierAdjuster,
  CreditRoomRead,
  DeliveryLookup,
  IncidentSettings,
  IncidentSettingsProvider,
  VolumeRead,
} from '../application/ports';
import { INCIDENT_TYPES, type IncidentRules, type IncidentType } from '../domain/incident';

/** {@link DeliveryLookup} over delivery's `DeliveryIncidentFacts`. */
export class DeliveryLookupAdapter implements DeliveryLookup {
  constructor(private readonly facts: DeliveryIncidentFacts) {}

  async factsOf(context: CallContext, deliveryId: string) {
    const found = await this.facts.forIncident(context, deliveryId as Id<'Delivery'>);
    return found === undefined ? undefined : { deliveryId, ...found };
  }
}

/** {@link CreditRoomRead} over billing's `DeliveryCreditRoom`; a refusal is no room. */
export class CreditRoomAdapter implements CreditRoomRead {
  constructor(private readonly room: DeliveryCreditRoom) {}

  async remainingOn(context: CallContext, deliveryId: string) {
    const result = await this.room.execute(context, { deliveryId });
    return result.ok ? result.value.remaining : 0n;
  }
}

/** {@link CourierAdjuster} over payouts' `RecordAdjustment` (its own protected key). */
export class CourierAdjusterAdapter implements CourierAdjuster {
  constructor(private readonly record: RecordAdjustment) {}

  async adjust(
    context: CallContext,
    input: Parameters<CourierAdjuster['adjust']>[1],
  ): ReturnType<CourierAdjuster['adjust']> {
    const result = await this.record.execute(context, {
      courierId: input.courierId,
      amount: input.amount,
      reason: 'damage-claim',
      key: input.key,
    });
    if (!result.ok) {
      const { error } = result;
      return {
        ok: false,
        error: { code: error.code, message: 'message' in error ? error.message : 'Not allowed' },
      };
    }
    return ok({ entryId: result.value.entry.id });
  }
}

/** {@link VolumeRead} over reporting's `DeliveryVolumes`; a refusal counts nothing. */
export class VolumeReadAdapter implements VolumeRead {
  constructor(private readonly volumesOf: DeliveryVolumes) {}

  async volumes(
    context: CallContext,
    since: Parameters<VolumeRead['volumes']>[1],
    until: Parameters<VolumeRead['volumes']>[2],
  ) {
    const result = await this.volumesOf.execute(context, { since, until });
    return result.ok ? result.value : { total: 0, bySeller: new Map(), byCourier: new Map() };
  }
}

/**
 * {@link IncidentSettingsProvider} over the Market configuration with the panel's settings in
 * force (never cached: an admin changes them in Settings > Incidents).
 */
export class ConfigIncidentSettings implements IncidentSettingsProvider {
  constructor(private readonly markets: MarketRegistry) {}

  get(marketId: MarketId): IncidentSettings {
    const market = this.markets.get(marketId);
    const section = market.incidents;
    const types = Object.fromEntries(
      INCIDENT_TYPES.map((type) => [type, section.types[type]]),
    ) as Record<IncidentType, { enabled: boolean; slaHours: number }>;
    const rules: IncidentRules = {
      currency: market.defaultCurrency,
      types,
      sources: { ...section.sources },
      creditMax: BigInt(section.credit.maxAmount),
      creditApprovalThreshold: BigInt(section.credit.approvalThreshold),
      adjustmentMax: BigInt(section.courierAdjustment.maxAmount),
    };
    return { rules, timezone: market.timezone };
  }
}
