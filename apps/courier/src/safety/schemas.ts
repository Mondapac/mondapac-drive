import { z } from 'zod';

/**
 * The courier side of the safety API (apps/api/src/modules/safety/contracts/http.ts), parsed at
 * the edge like the rest of the app's responses.
 */
export const REPORT_KINDS = [
  'aggressive-person',
  'harassment',
  'dangerous-animal',
  'unsafe-access',
  'unsafe-area',
  'other',
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

const instant = z.iso.datetime({ offset: true });
const point = z.object({ lat: z.number(), lng: z.number() });

export const safetyZone = z.object({
  id: z.string(),
  serviceAreaCode: z.string().nullable(),
  center: point.nullable(),
  radiusMetres: z.number().nullable(),
  reason: z.string(),
  startsAt: instant,
  until: instant,
  endedAt: instant.nullable(),
});
export type SafetyZone = z.infer<typeof safetyZone>;

export const emergencyContact = z.object({
  name: z.string(),
  phone: z.string(),
  relation: z.string().nullable(),
  updatedAt: instant,
});
export type EmergencyContact = z.infer<typeof emergencyContact>;

export const checkIn = z.object({
  id: z.string(),
  deliveryId: z.string().nullable(),
  reason: z.enum(['night', 'flagged-address']),
  dueAt: instant,
  intervalMinutes: z.number(),
  startedAt: instant,
});
export type CheckIn = z.infer<typeof checkIn>;

export const alert = z.object({
  id: z.string(),
  kind: z.enum(['emergency', 'missed-check-in', 'long-stop']),
  status: z.enum(['checking', 'open', 'acknowledged', 'resolved', 'cancelled']),
  raisedAt: instant,
  courierSafeAt: instant.nullable(),
});
export type SafetyAlert = z.infer<typeof alert>;

export const safetyStatus = z.object({
  emergency: z.object({ enabled: z.boolean(), dialNumber: z.string() }),
  heartbeatSeconds: z.number().int().min(0),
  openEmergency: alert.nullable(),
  pendingCheck: alert.nullable(),
  checkIn: z.object({
    required: z.boolean(),
    reason: z.enum(['night', 'flagged-address']).nullable(),
    active: checkIn.nullable(),
  }),
  notices: z.array(safetyZone),
  reports: z.object({
    enabled: z.boolean(),
    // A kind this version of the app has no label for is not offered.
    kinds: z
      .array(z.string())
      .transform((kinds) => REPORT_KINDS.filter((known) => kinds.includes(known))),
  }),
  contact: emergencyContact.nullable(),
});
export type SafetyStatus = z.infer<typeof safetyStatus>;

export const report = z.object({
  id: z.string(),
  kind: z.string(),
  stop: z.enum(['pickup', 'dropoff']),
  place: z.string(),
  avoid: z.boolean(),
  avoidUntil: instant.nullable(),
  createdAt: instant,
});
export type SafetyReport = z.infer<typeof report>;

export const avoidList = z.object({ items: z.array(report) });

export interface Position {
  readonly lat: number;
  readonly lng: number;
  readonly accuracyMetres?: number;
}

export interface HeartbeatInput extends Position {
  readonly deliveryId?: string | null;
}

export interface EmergencyInput extends Partial<Position> {
  readonly deliveryId?: string | null;
}

export interface ContactInput {
  readonly name: string;
  readonly phone: string;
  readonly relation?: string | null;
}

export interface ReportInput {
  readonly deliveryId: string;
  readonly stop: 'pickup' | 'dropoff';
  readonly kind: ReportKind;
  readonly note?: string | null;
  readonly avoid: boolean;
}
