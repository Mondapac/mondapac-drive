import type { GeoPoint, Id, Temporal } from '@mondapac-drive/shared-kernel';

export type StopKind = 'pickup' | 'dropoff';
export type PinSource = 'learned' | 'corrected';

export interface Pin {
  readonly point: GeoPoint;
  readonly source: PinSource;
}

/** What is known about one address of a Market. */
export interface Place {
  readonly id: Id<'Place'>;
  readonly addressKey: string;
  readonly address: string;
  readonly postcode: string;
  readonly searchText: string;
  readonly building: string | null;
  readonly entrance: string | null;
  readonly parking: string | null;
  /** The gate or door code, encrypted; the plain code exists only in the courier's answer. */
  readonly accessCodeSealed: string | null;
  /** Whether a data key was made for this place. */
  readonly hasDataKey: boolean;
  readonly pin: Pin | null;
  readonly sampleCount: number;
  /** The reference point of the address: the geocoder's where known, else the latest booked. */
  readonly anchor: GeoPoint;
  readonly anchorGeocoded: boolean;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  readonly version: number;
}

export interface PlaceNote {
  readonly id: Id<'PlaceNote'>;
  readonly placeId: Id<'Place'>;
  readonly body: string;
  readonly authorAccountId: string;
  readonly createdAt: Temporal.Instant;
  readonly hiddenAt: Temporal.Instant | null;
}

export interface PinSample {
  readonly id: Id<'PinSample'>;
  readonly placeId: Id<'Place'>;
  readonly kind: 'proof' | 'correction';
  readonly point: GeoPoint;
  /** Who corrected the pin; null for a proof sample. */
  readonly authorAccountId: string | null;
  readonly recordedAt: Temporal.Instant;
}

export function newPlace(input: {
  readonly id: Id<'Place'>;
  readonly addressKey: string;
  readonly address: string;
  readonly postcode: string;
  readonly searchText: string;
  readonly anchor: GeoPoint;
  readonly anchorGeocoded: boolean;
  readonly now: Temporal.Instant;
}): Place {
  const { now, ...rest } = input;
  return {
    ...rest,
    building: null,
    entrance: null,
    parking: null,
    accessCodeSealed: null,
    hasDataKey: false,
    pin: null,
    sampleCount: 0,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
}

/** The values a courier's change replaced. */
export interface PlaceRevision {
  readonly id: Id<'PlaceRevision'>;
  readonly placeId: Id<'Place'>;
  readonly version: number;
  readonly entrance: string | null;
  readonly parking: string | null;
  readonly accessCodeSealed: string | null;
  readonly changedBy: string;
  readonly changedAt: Temporal.Instant;
}

/** Whether the courier is heading to, or at, this stop: a gate code and the pin are only then. */
export function isCurrentStop(status: string, stop: StopKind): boolean {
  return stop === 'pickup'
    ? status === 'ASSIGNED' || status === 'AT_PICKUP'
    : status === 'PICKED_UP' || status === 'AT_DROPOFF';
}

/** Longest gate or door code, in characters. */
export const MAX_ACCESS_CODE = 40;

/**
 * A courier's free text: trimmed, empty is none (null), at most `max` characters, and no control
 * character but a newline. Answers undefined for text that is refused.
 */
export function cleanText(value: string, max: number): string | null | undefined {
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (text === '') return null;
  if ([...text].length > max || /[^\P{Cc}\n]|[\u202A-\u202E\u2066-\u2069]/u.test(text)) {
    return undefined;
  }
  return text;
}
