import { z } from 'zod';

/** Parcel scanning and chain of custody (handoff 93). Objects are not strict, as elsewhere. */

export const SCAN_STAGES = ['pickup', 'dropoff'] as const;
export type ScanStage = (typeof SCAN_STAGES)[number];

/** A parcel code is 1 to 64 printable characters. */
export const CODE_PATTERN = /^[\x20-\x7e]{1,64}$/;
export const MAX_REASON_LENGTH = 200;

const mode = z.enum(['off', 'optional', 'required']);
export type ScanMode = z.infer<typeof mode>;

const guard = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ok') }),
  z.object({
    state: z.literal('blocked'),
    code: z.enum(['parcel.scan-required', 'parcel.wrong-parcel']),
    missing: z.array(z.string()),
  }),
]);
export type ScanGuard = z.infer<typeof guard>;

export const deliveryParcels = z.object({
  policy: z.object({ pickup: mode, dropoff: mode, allowManualEntry: z.boolean() }),
  parcels: z.array(
    z.object({
      seq: z.number().int(),
      code: z.string().min(1),
      source: z.enum(['merchant', 'drive']),
      pickedUp: z.boolean(),
      droppedOff: z.boolean(),
    }),
  ),
  guards: z.object({ pickup: guard, dropoff: guard }),
});
export type DeliveryParcels = z.infer<typeof deliveryParcels>;

export const scanResult = z.object({
  matched: z.array(z.string()),
  missing: z.array(z.string()),
  extra: z.array(z.object({ code: z.string(), otherDeliveryNumber: z.number().int().optional() })),
  complete: z.boolean(),
});
export type ScanResult = z.infer<typeof scanResult>;

export interface ParcelScan {
  readonly code: string;
  readonly method: 'camera' | 'manual';
  readonly reason?: string;
}

export interface ScanInput {
  readonly stage: ScanStage;
  readonly scans: readonly ParcelScan[];
  /** The courier's last known position, when the app already may read it. */
  readonly point?: { readonly lat: number; readonly lng: number };
}
