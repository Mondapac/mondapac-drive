import type { CallContext, Id, MarketId } from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { DeliveryDispatchView } from '../../delivery';
import type { DeliveryTrailForReview } from '../../tracking';
import type {
  DeliveryDropoffs,
  DeliveryTrails,
  IntegritySettingsProvider,
} from '../application/ports';
import type { IntegritySettings, LatLng, TrailPoint } from '../domain/signals';

/** {@link DeliveryDropoffs} over delivery's system read (rule `system`). */
export class DeliveryViewDropoffs implements DeliveryDropoffs {
  constructor(private readonly view: DeliveryDispatchView) {}

  async dropoff(
    context: CallContext,
    deliveryId: string,
  ): Promise<{ readonly point: LatLng; readonly postcode: string } | undefined> {
    const read = await this.view.forDispatch(context, deliveryId as Id<'Delivery'>);
    if (read === undefined) return undefined;
    return { point: read.dropoff.point, postcode: read.dropoff.postcode };
  }
}

/** {@link DeliveryTrails} over tracking's system read (rule `system`). */
export class TrackingTrails implements DeliveryTrails {
  constructor(private readonly read: DeliveryTrailForReview) {}

  async trail(context: CallContext, deliveryId: string): Promise<TrailPoint[]> {
    const result = await this.read.execute(context, { deliveryId });
    if (!result.ok) throw new Error(`tracking trail read refused: ${result.error.code}`);
    return result.value.map((crumb) => ({
      point: crumb.point,
      accuracyMetres: crumb.accuracyMetres,
      at: crumb.recordedAt,
    }));
  }
}

/** The Market's `integrity` section, with the panel's changes applied (MarketRegistry). */
export class ConfigIntegritySettings implements IntegritySettingsProvider {
  constructor(private readonly markets: MarketRegistry) {}

  get(marketId: MarketId): IntegritySettings {
    return this.markets.get(marketId).integrity;
  }
}
