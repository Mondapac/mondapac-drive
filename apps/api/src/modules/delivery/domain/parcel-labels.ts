import { DeliveryDomainError } from './errors';

// Parcel labels (package 93): the codes on a delivery's parcels. A merchant may send its own
// barcode per parcel; a parcel without one gets a Drive code, printed on Drive's own label.

export const LABEL_SOURCES = ['merchant', 'drive'] as const;
export type LabelSource = (typeof LABEL_SOURCES)[number];

/** One parcel of a delivery: its place in the booking (1, 2, ...) and the code on its label. */
export interface ParcelLabel {
  readonly seq: number;
  readonly code: string;
  readonly source: LabelSource;
}

/** The most parcels one delivery may ever take; the Market's `maxParcels` is at most this. */
export const PARCEL_LIMIT = 50;
export const MAX_CODE_LENGTH = 64;

/** Printable ASCII without spaces: what a Code 128 or QR label and a scanner both carry. */
const CODE = /^[!-~]{1,64}$/u;

/** A code as scanned or typed: trimmed; refused unless 1..64 printable characters. */
export function codeOf(raw: unknown): string {
  const code = typeof raw === 'string' ? raw.trim() : '';
  if (!CODE.test(code)) {
    throw new DeliveryDomainError(
      'parcel.invalid-code',
      `A parcel code is 1 to ${MAX_CODE_LENGTH} printable characters without spaces`,
    );
  }
  return code;
}

/**
 * Drive's code for a parcel without the merchant's barcode: `MD`, the last 10 hex digits of
 * the delivery id (the random part of a UUIDv7) and the parcel's number, e.g. `MDA1B2C3D4E501`.
 * Letters and digits only, so it reads on any label.
 */
export function driveCode(deliveryId: string, seq: number): string {
  const hex = deliveryId.replace(/-/gu, '').slice(-10).toUpperCase();
  return `MD${hex}${String(seq).padStart(2, '0')}`;
}

/**
 * The labels of a new delivery: one per requested parcel, the merchant's barcode or a Drive
 * code; without a list, one Drive-labelled parcel. Refuses more than `maxParcels` and a code
 * given twice.
 */
export function labelsFor(
  deliveryId: string,
  requested: readonly { readonly barcode?: string }[] | undefined,
  maxParcels: number,
): ParcelLabel[] {
  const list = requested === undefined || requested.length === 0 ? [{}] : requested;
  const limit = Math.min(maxParcels, PARCEL_LIMIT);
  if (list.length > limit) {
    throw new DeliveryDomainError('parcel.too-many', `A delivery takes at most ${limit} parcels`);
  }
  const seen = new Set<string>();
  return list.map((entry, index) => {
    const seq = index + 1;
    const label: ParcelLabel =
      entry.barcode === undefined
        ? { seq, code: driveCode(deliveryId, seq), source: 'drive' }
        : { seq, code: codeOf(entry.barcode), source: 'merchant' };
    if (seen.has(label.code)) {
      throw new DeliveryDomainError(
        'parcel.duplicate-code',
        `Parcel code ${label.code} is listed twice`,
      );
    }
    seen.add(label.code);
    return label;
  });
}

/** The labels of a delivery booked before package 93: one Drive-labelled parcel. */
export function legacyLabels(deliveryId: string): ParcelLabel[] {
  return [{ seq: 1, code: driveCode(deliveryId, 1), source: 'drive' }];
}
