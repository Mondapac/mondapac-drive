// The places API as the panel reads it (package 94: address memory and geofence arrival).
// Contract: apps/api/src/modules/places admin routes. A door or gate code never reaches the panel:
// only whether a place has one.

export const PLACE_KEYS = { view: 'places.place.view', manage: 'places.place.manage' } as const;

export type PinSource = 'learned' | 'corrected';

export interface PlaceRow {
  readonly id: string;
  readonly address: string;
  readonly postcode: string;
  readonly building: string | null;
  readonly pinSource: PinSource | null;
  readonly sampleCount: number;
  readonly noteCount: number;
  readonly hasAccessCode: boolean;
  readonly entrance: string | null;
  readonly parking: string | null;
  readonly updatedAt: string;
}

export interface PlaceList {
  readonly items: readonly PlaceRow[];
  readonly nextCursor: string | null;
}

export interface PlaceNote {
  readonly id: string;
  readonly body: string;
  readonly createdAt: string;
  readonly hidden: boolean;
  readonly authorAccountId: string;
}

/** A courier's "the pin is wrong, I am at the right spot". */
export interface PinCorrection {
  readonly authorAccountId: string;
  readonly at: string;
}

export interface PlaceDetailBody extends PlaceRow {
  readonly pin: { readonly lat: number; readonly lng: number } | null;
  readonly notes: readonly PlaceNote[];
  readonly corrections: readonly PinCorrection[];
}

export type LowConfidenceReason = 'postcode-only' | 'pin-gap';

export interface ArrivalLog {
  readonly mode: 'shadow' | 'on';
  readonly detectedAt: string;
  readonly manualAt: string | null;
  readonly undoneAt: string | null;
}

export interface StopCheck {
  readonly lowConfidence: boolean;
  readonly reason: LowConfidenceReason | null;
  readonly gapMetres: number | null;
  readonly placeId: string | null;
  readonly arrivals: readonly ArrivalLog[];
}

export interface DeliveryChecks {
  readonly pickup: StopCheck;
  readonly dropoff: StopCheck;
}

export interface GeofenceSummary {
  readonly mode: 'off' | 'shadow' | 'on';
  readonly detected: number;
  readonly withManual: number;
  readonly medianGapSeconds: number | null;
  readonly p90GapSeconds: number | null;
  readonly autoApplied: number;
  readonly undone: number;
}
