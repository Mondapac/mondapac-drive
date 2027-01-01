import { geoPoint, type GeoPoint } from '@mondapac-drive/shared-kernel';
import { metresBetween } from './distance';
import type { Pin, PinSample } from './place';
import type { PlacesSettings } from './settings';

export interface LearnedPin {
  readonly pin: Pin | null;
  /** The samples the pin stands on (or those that count so far, without a pin). */
  readonly sampleCount: number;
}

type Sample = Pick<PinSample, 'kind' | 'point' | 'recordedAt' | 'authorAccountId'>;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

const newestFirst = (a: Sample, b: Sample): number =>
  b.recordedAt.epochMilliseconds - a.recordedAt.epochMilliseconds;

/** Corrections of this many different couriers decide the pin without the handovers. */
export const DECIDING_CORRECTION_AUTHORS = 2;

/**
 * The newest correction of each author, then the newest `maxSamples` of each kind: a correction
 * is never pushed out by handovers, and one courier counts once.
 */
export function keptSamples<S extends Sample>(samples: readonly S[], maxSamples: number): S[] {
  const authors = new Set<string | null>();
  const corrections = samples
    .filter((sample) => sample.kind === 'correction')
    .sort(newestFirst)
    .filter((sample) => {
      if (authors.has(sample.authorAccountId)) return false;
      authors.add(sample.authorAccountId);
      return true;
    });
  const proofs = samples.filter((sample) => sample.kind === 'proof').sort(newestFirst);
  return [...corrections.slice(0, maxSamples), ...proofs.slice(0, maxSamples)];
}

/**
 * The point samples are judged against: the geocoder's for this stop, else the geocoder's the
 * place remembers, else the booked (merchant's or postcode's) point.
 */
export function referencePoint(
  place: { readonly anchor: GeoPoint; readonly anchorGeocoded: boolean } | undefined,
  stop: { readonly point: GeoPoint; readonly geocodePrecision: 'address' | 'postcode' | null },
): GeoPoint {
  if (stop.geocodePrecision === 'address') return stop.point;
  return place?.anchorGeocoded === true ? place.anchor : stop.point;
}

/**
 * The pin of a place, per coordinate a median, over the samples within `maxShiftMetres` of the
 * reference point:
 * - corrections of at least two couriers decide alone;
 * - else one courier's correction counts as one sample beside the handovers, and there is a pin
 *   once there are `minSamples`;
 * - none while the learned pin is off.
 */
export function learnedPin(
  samples: readonly Sample[],
  reference: GeoPoint,
  settings: PlacesSettings['learnedPin'],
): LearnedPin {
  if (!settings.enabled) return { pin: null, sampleCount: 0 };
  const near = keptSamples(samples, settings.maxSamples).filter(
    (sample) => metresBetween(sample.point, reference) <= settings.maxShiftMetres,
  );
  const corrections = near.filter((sample) => sample.kind === 'correction');
  const decided =
    new Set(corrections.map((sample) => sample.authorAccountId)).size >=
    DECIDING_CORRECTION_AUTHORS;
  const counted = decided ? corrections : near;
  if (counted.length === 0 || (!decided && counted.length < settings.minSamples)) {
    return { pin: null, sampleCount: counted.length };
  }
  return {
    pin: {
      point: geoPoint(
        median(counted.map((sample) => sample.point.lat)),
        median(counted.map((sample) => sample.point.lng)),
      ),
      source: decided ? 'corrected' : 'learned',
    },
    sampleCount: counted.length,
  };
}
