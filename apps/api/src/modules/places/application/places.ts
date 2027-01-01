import type { CallContext, Clock, IdGenerator, MarketContext } from '@mondapac-drive/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { newPlace, type Pin, type PinSample, type Place } from '../domain/place';
import { keptSamples, learnedPin, referencePoint } from '../domain/pin';
import type { PlacesSettings } from '../domain/settings';
import type {
  DeliveryStops,
  PlaceKeys,
  PlacesRepository,
  PlacesSettingsProvider,
  StopOfDelivery,
} from './ports';

export interface PlacesDependencies {
  readonly places: PlacesRepository;
  readonly keys: PlaceKeys;
  readonly deliveries: DeliveryStops;
  readonly settings: PlacesSettingsProvider;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

export const courierOf = (context: CallContext): string | null =>
  context.actor.kind === 'authenticated' && context.actor.population === 'courier'
    ? context.actor.accountId
    : null;

export const isAdmin = (context: CallContext): boolean =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin';

export const isSystem = (context: CallContext): boolean => context.actor.kind === 'system';

/** The pin a stop's courier and the geofence use: none while learned pins are off. */
export const pinInUse = (place: Place | undefined, settings: PlacesSettings): Pin | null =>
  settings.learnedPin.enabled ? (place?.pin ?? null) : null;

/** The place of a stop, when one is known. Inside a unit. */
export function placeOfStop(
  deps: Pick<PlacesDependencies, 'places' | 'keys'>,
  market: MarketContext,
  stop: StopOfDelivery,
): Promise<Place | undefined> {
  return deps.places.findByKey(market, deps.keys.of(stop.address, stop.postcode).addressKey);
}

/** The place of a stop, made when there is none yet. Inside a read-write unit. */
export async function placeForStop(
  deps: Pick<PlacesDependencies, 'places' | 'keys' | 'ids' | 'clock'>,
  market: MarketContext,
  stop: StopOfDelivery,
): Promise<Place> {
  const key = deps.keys.of(stop.address, stop.postcode);
  const found = await deps.places.findByKey(market, key.addressKey);
  if (found !== undefined) return found;
  const place = newPlace({
    id: deps.ids.next<'Place'>(),
    ...key,
    address: stop.address,
    postcode: stop.postcode,
    anchor: stop.point,
    anchorGeocoded: stop.geocodePrecision === 'address',
    now: deps.clock.now(),
  });
  if (await deps.places.insert(market, place)) return place;
  // Made meanwhile by another request.
  return (await deps.places.findByKey(market, key.addressKey))!;
}

/**
 * Adds one sample, keeps the newest of each kind and answers the place with its pin computed
 * again (the next version, not yet saved). Inside a read-write unit.
 */
export async function withSample(
  deps: Pick<PlacesDependencies, 'places' | 'ids' | 'clock'>,
  market: MarketContext,
  place: Place,
  stop: StopOfDelivery,
  sample: Pick<PinSample, 'kind' | 'point' | 'authorAccountId' | 'recordedAt'>,
  settings: PlacesSettings,
): Promise<Place> {
  const added: PinSample = { id: deps.ids.next<'PinSample'>(), placeId: place.id, ...sample };
  await deps.places.addSample(market, added);
  const all = await deps.places.samplesOf(market, place.id);
  const kept = keptSamples(all, settings.learnedPin.maxSamples);
  const dropped = all.filter((item) => !kept.some((other) => other.id === item.id));
  if (dropped.length > 0) {
    await deps.places.deleteSamples(
      market,
      dropped.map((item) => item.id),
    );
  }
  const anchor = referencePoint(place, stop);
  const learned = learnedPin(kept, anchor, settings.learnedPin);
  return {
    ...place,
    anchor,
    anchorGeocoded: place.anchorGeocoded || stop.geocodePrecision === 'address',
    pin: learned.pin,
    sampleCount: learned.sampleCount,
    updatedAt: deps.clock.now(),
    version: place.version + 1,
  };
}
