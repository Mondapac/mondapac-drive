import { createHash } from 'node:crypto';
import type {
  CallContext,
  Id,
  MarketContext,
  MarketId,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { fieldLabel } from '../../../platform/subject-keys/labels';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type {
  DeliveryPlacesView,
  RecordAutoArrival,
  UndoAutoArrival,
  ViewAssignment,
  ViewStopsOfDeliveries,
  ViewDelivery,
  DeliveryState,
} from '../../delivery';
import type { FindStopPresence, OwnLivePosition, PositionAtTime } from '../../tracking';
import type {
  AccessCodes,
  CourierTracking,
  DeliveryStops,
  JobStops,
  PlaceKeys,
  PlacesSettingsProvider,
  StopArrivalOfDelivery,
  StopOfDelivery,
} from '../application/ports';
import { normalisedAddress, placeIdentity } from '../domain/address';
import type { StopKind } from '../domain/place';

export class Sha256PlaceKeys implements PlaceKeys {
  of(address: string, postcode: string) {
    return {
      addressKey: createHash('sha256').update(placeIdentity(address, postcode)).digest('hex'),
      searchText: `${normalisedAddress(address)} ${postcode.trim().toLowerCase()}`.slice(0, 600),
    };
  }
}

const ACCESS_CODE_FIELD = fieldLabel('places.place.access-code');

/**
 * Gate codes under a data key of the place (platform subject keys: authenticated encryption
 * bound to the Market, the place and the field).
 */
export class SubjectKeyAccessCodes implements AccessCodes {
  constructor(private readonly keys: SubjectKeyService) {}

  async seal(market: MarketContext, placeId: Id<'Place'>, hasKey: boolean, code: string) {
    if (!hasKey) await this.keys.createKey(market, placeId);
    const sealed = await this.keys.encrypt(market, placeId, ACCESS_CODE_FIELD, code);
    // Never store a code in clear.
    if (!sealed.ok) throw new Error('places: the data key of the place was destroyed');
    return sealed.value;
  }

  async open(market: MarketContext, placeId: Id<'Place'>, sealed: string) {
    const opened = await this.keys.decrypt(market, placeId, ACCESS_CODE_FIELD, sealed);
    return opened.ok ? opened.value : null;
  }
}

/** A delivery's history as the places read gives it. */
function jobStopsOf(delivery: DeliveryState): JobStops {
  const stop = (value: DeliveryState['pickup']): StopOfDelivery => ({
    address: value.address,
    postcode: value.postcode,
    point: value.point,
    geocodePrecision: value.geocodePrecision ?? null,
  });
  const arrival = (type: string): StopArrivalOfDelivery | null => {
    const entry = delivery.history.filter((item) => item.type === type).at(-1);
    return entry === undefined ? null : { at: entry.at, automatic: entry.reason === 'geofence' };
  };
  return {
    status: delivery.status,
    courierId: delivery.courierId ?? null,
    pickup: stop(delivery.pickup),
    dropoff: stop(delivery.dropoff),
    arrivals: { pickup: arrival('arrived_at_pickup'), dropoff: arrival('arrived_at_dropoff') },
  };
}

export class DeliveryModuleStops implements DeliveryStops {
  constructor(
    private readonly views: {
      readonly assignment: ViewAssignment;
      readonly admin: ViewDelivery;
      readonly system: DeliveryPlacesView;
      readonly record: RecordAutoArrival;
      readonly undo: UndoAutoArrival;
      readonly many: ViewStopsOfDeliveries;
    },
  ) {}

  async stopsForAdmin(context: CallContext, deliveryIds: readonly Id<'Delivery'>[]) {
    const read = await this.views.many.execute(context, { deliveryIds });
    return new Map(
      (read.ok ? read.value : []).map((item) => [
        item.deliveryId as string,
        { pickup: item.pickup, dropoff: item.dropoff },
      ]),
    );
  }

  async assignment(context: CallContext, deliveryId: Id<'Delivery'>) {
    const read = await this.views.assignment.execute(context, { deliveryId });
    return read.ok ? jobStopsOf(read.value) : undefined;
  }

  async forAdmin(context: CallContext, deliveryId: Id<'Delivery'>) {
    const read = await this.views.admin.execute(context, { deliveryId });
    return read.ok ? jobStopsOf(read.value) : undefined;
  }

  async forSystem(context: CallContext, deliveryId: Id<'Delivery'>) {
    const read = await this.views.system.execute(context, { deliveryId });
    if (!read.ok) throw new Error(`places: delivery read refused: ${read.error.code}`);
    return read.value;
  }

  async recordArrival(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
    courierId: string,
    stop: StopKind,
  ) {
    const done = await this.views.record.execute(context, { deliveryId, courierId, stop });
    return done.ok && done.value;
  }

  async undoArrival(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
    stop: StopKind,
    undoSeconds: number,
  ) {
    const done = await this.views.undo.execute(context, { deliveryId, stop, undoSeconds });
    if (done.ok) return 'undone';
    return done.error.code === 'delivery.undo-expired' ? 'expired' : 'refused';
  }
}

export class TrackingModuleCouriers implements CourierTracking {
  constructor(
    private readonly stopPresence: FindStopPresence,
    private readonly positions: PositionAtTime,
    private readonly own: OwnLivePosition,
  ) {}

  async ownPosition(context: CallContext) {
    const found = await this.own.execute(context, {});
    if (!found.ok) throw new Error(`places: own position refused: ${found.error.code}`);
    return found.value;
  }

  async presence(context: CallContext) {
    const found = await this.stopPresence.execute(context, {});
    if (!found.ok) throw new Error(`places: tracking presence refused: ${found.error.code}`);
    return found.value;
  }

  async positionAt(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
    courierId: string,
    at: Temporal.Instant,
  ) {
    const found = await this.positions.execute(context, { deliveryId, courierId, at });
    if (!found.ok) throw new Error(`places: tracking position refused: ${found.error.code}`);
    return found.value;
  }
}

export class ConfigPlacesSettings implements PlacesSettingsProvider {
  constructor(private readonly markets: MarketRegistry) {}

  get(marketId: MarketId) {
    return this.markets.get(marketId).places;
  }
}
