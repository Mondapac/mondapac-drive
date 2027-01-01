// The Market's scanning rules (package 93, settings section `scanning`), and the rule that
// applies to one delivery: the merchant's override, else its area's, else the Market's.

export const SCAN_MODES = ['off', 'optional', 'required'] as const;
export type ScanMode = (typeof SCAN_MODES)[number];

export const SCAN_STAGES = ['pickup', 'dropoff'] as const;
export type ScanStage = (typeof SCAN_STAGES)[number];

export const LABEL_FORMATS = ['qr', 'code128'] as const;
export type LabelFormat = (typeof LABEL_FORMATS)[number];

export interface ScanOverride {
  readonly pickup?: ScanMode;
  readonly dropoff?: ScanMode;
}

/** Config `delivery.scanning`. */
export interface ScanningSettings {
  readonly pickup: ScanMode;
  readonly dropoff: ScanMode;
  readonly allowManualEntry: boolean;
  readonly labelFormat: LabelFormat;
  readonly maxParcels: number;
  /** Days the courier's position at a scan is kept in the custody log; then cleared. */
  readonly pointRetentionDays: number;
  /** How often a merchant may set a delivery's parcels again after booking. */
  readonly maxParcelChanges: number;
  readonly areas: Readonly<Record<string, ScanOverride>>;
  readonly merchants: Readonly<Record<string, ScanOverride>>;
}

/** Nothing scanned: a Market whose file has no `scanning`. */
export const NO_SCANNING: ScanningSettings = Object.freeze({
  pickup: 'off',
  dropoff: 'off',
  allowManualEntry: true,
  labelFormat: 'qr',
  maxParcels: 20,
  pointRetentionDays: 30,
  maxParcelChanges: 10,
  areas: {},
  merchants: {},
});

/** What one delivery asks of the courier. */
export interface ScanPolicy {
  readonly pickup: ScanMode;
  readonly dropoff: ScanMode;
  readonly allowManualEntry: boolean;
}

export function scanPolicyFor(
  settings: ScanningSettings,
  delivery: { readonly serviceAreaCode: string; readonly merchantId: string },
): ScanPolicy {
  const area = Object.hasOwn(settings.areas, delivery.serviceAreaCode)
    ? settings.areas[delivery.serviceAreaCode]
    : undefined;
  const merchant = Object.hasOwn(settings.merchants, delivery.merchantId)
    ? settings.merchants[delivery.merchantId]
    : undefined;
  return {
    pickup: merchant?.pickup ?? area?.pickup ?? settings.pickup,
    dropoff: merchant?.dropoff ?? area?.dropoff ?? settings.dropoff,
    allowManualEntry: settings.allowManualEntry,
  };
}
