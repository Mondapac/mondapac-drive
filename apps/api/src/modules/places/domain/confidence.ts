import type { GeoPoint } from '@mondapac-drive/shared-kernel';
import { metresBetween } from './distance';
import type { PlacesSettings } from './settings';

export interface StopConfidence {
  readonly lowConfidence: boolean;
  readonly reason: 'postcode-only' | 'pin-gap' | null;
  /** From the booked point to the known pin; null without a pin. */
  readonly gapMetres: number | null;
}

/**
 * Whether the booked point of a stop is doubtful: the geocoder only found the postcode's centre,
 * or the known pin is more than `pinGapMetres` away from it. Never while the warning is off.
 */
export function stopConfidence(
  precision: 'address' | 'postcode' | null,
  booked: GeoPoint,
  pin: GeoPoint | null,
  settings: PlacesSettings['lowConfidence'],
): StopConfidence {
  const gapMetres = pin === null ? null : metresBetween(booked, pin);
  const reason = !settings.warn
    ? null
    : precision === 'postcode'
      ? 'postcode-only'
      : gapMetres !== null && gapMetres > settings.pinGapMetres
        ? 'pin-gap'
        : null;
  return { lowConfidence: reason !== null, reason, gapMetres };
}
