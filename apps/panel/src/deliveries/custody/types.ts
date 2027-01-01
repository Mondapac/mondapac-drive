// Package 93: chain of custody as the admin API answers it
// (GET delivery/admin/deliveries/:id/custody).

export type ScanStage = 'pickup' | 'dropoff';
export type ScanMode = 'off' | 'optional' | 'required';

export type CustodyGuard =
  | { readonly state: 'ok' }
  | {
      readonly state: 'blocked';
      readonly code: 'parcel.scan-required' | 'parcel.wrong-parcel';
      readonly missing: readonly string[];
    };

export interface CustodyParcel {
  readonly seq: number;
  readonly code: string;
  readonly source: 'merchant' | 'drive';
}

export type CustodyStep =
  | 'labelled'
  | 'scanned'
  | 'wrong_parcel'
  | 'override'
  | 'handed_to_courier'
  | 'handed_to_recipient'
  | 'returned_to_sender';

export interface CustodyEntry {
  readonly id: string;
  readonly at: string;
  readonly step: CustodyStep;
  readonly stage: ScanStage | null;
  readonly code: string | null;
  readonly parcelSeq: number | null;
  readonly method: 'camera' | 'manual' | null;
  readonly reason: string | null;
  readonly actor: {
    readonly kind: 'courier' | 'admin' | 'merchant' | 'system';
    readonly id: string;
  };
  readonly point: { readonly lat: number; readonly lng: number } | null;
  readonly attempt: number;
}

export interface CustodyBody {
  readonly policy: {
    readonly pickup: ScanMode;
    readonly dropoff: ScanMode;
    readonly allowManualEntry: boolean;
  };
  readonly labelFormat: 'qr' | 'code128';
  readonly parcels: readonly CustodyParcel[];
  readonly guards: Readonly<Record<ScanStage, CustodyGuard>>;
  /** Oldest first. */
  readonly entries: readonly CustodyEntry[];
}

export const SCAN_STAGES: readonly ScanStage[] = ['pickup', 'dropoff'];

/** The longest override reason the API takes. */
export const REASON_MAX = 200;
