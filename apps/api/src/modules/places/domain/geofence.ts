import type { GeoPoint, Temporal } from '@mondapac-drive/shared-kernel';
import { metresBetween } from './distance';
import type { PlacesSettings } from './settings';

/** A live position older than this says nothing about where the courier is now. */
export const MAX_POSITION_AGE_SECONDS = 60;
/** A dwell not seen for longer than this starts again. */
export const MAX_PRESENCE_GAP_SECONDS = 30;

export interface CourierPosition {
  readonly point: GeoPoint;
  readonly accuracyMetres: number;
  readonly recordedAt: Temporal.Instant;
}

export interface Dwell {
  readonly courierId: string;
  readonly since: Temporal.Instant;
  readonly lastSeenAt: Temporal.Instant;
}

const secondsBetween = (from: Temporal.Instant, to: Temporal.Instant): number =>
  (to.epochMilliseconds - from.epochMilliseconds) / 1000;

/** Whether the courier is at the stop: a fresh, accurate position within the radius. */
export function isPresent(
  position: CourierPosition,
  target: GeoPoint,
  settings: Pick<PlacesSettings['autoArrival'], 'radiusMetres' | 'maxAccuracyMetres'>,
  now: Temporal.Instant,
): boolean {
  return (
    position.accuracyMetres <= settings.maxAccuracyMetres &&
    secondsBetween(position.recordedAt, now) <= MAX_POSITION_AGE_SECONDS &&
    metresBetween(position.point, target) <= settings.radiusMetres
  );
}

/**
 * The dwell of a courier who is present now: it goes on from the previous one of the same
 * courier unless that was not seen lately; `arrived` once it lasted `dwellSeconds`.
 */
export function dwelling(
  previous: Dwell | undefined,
  courierId: string,
  now: Temporal.Instant,
  dwellSeconds: number,
): Dwell & { readonly arrived: boolean } {
  const goesOn =
    previous !== undefined &&
    previous.courierId === courierId &&
    secondsBetween(previous.lastSeenAt, now) <= MAX_PRESENCE_GAP_SECONDS;
  const since = goesOn ? previous.since : now;
  return { courierId, since, lastSeenAt: now, arrived: secondsBetween(since, now) >= dwellSeconds };
}
