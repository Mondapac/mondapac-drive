import { HttpException } from '@nestjs/common';
import type { Result } from '@mondapac-drive/shared-kernel';
import { z, ZodError } from 'zod';
import type {
  CourierStatus,
  EmergencyContactRecord,
} from '../application/use-cases/courier-safety.use-case';
import type * as Wire from '../contracts/http';
import type { Alert, CheckIn, SafetyReport, SafetyZone } from '../domain/records';

/** The status of each refusal; any other code is a broken domain rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'access.unauthenticated': 401,
  'access.denied': 403,
  'safety.alert-not-found': 404,
  'safety.check-in-not-found': 404,
  'safety.report-not-found': 404,
  'safety.zone-not-found': 404,
  'safety.delivery-not-found': 404,
  'safety.conflict': 409,
  'safety.alert-state': 409,
  'safety.alert-shadow': 409,
  'safety.check-in-state': 409,
  'safety.check-in-not-required': 409,
  'safety.report-state': 409,
  'safety.zone-state': 409,
  'safety.feature-off': 409,
  'request.throttled': 429,
  'access.unavailable': 503,
});

interface Refusal {
  readonly code: string;
  readonly message?: string;
}

export function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** Parses a body or query with zod; a refusal names the fields and issues, never the values. */
export function parsed<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ZodError) {
      throw fail(400, 'validation.failed', {
        fields: error.issues
          .slice(0, 10)
          .map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      });
    }
    throw error;
  }
}

/** The value, or the refusal as its HTTP status with the code (the message is for people). */
export function answer<T>(result: Result<T, Refusal>): T {
  if (result.ok) return result.value;
  const { code, message } = result.error;
  throw fail(STATUS[code] ?? 422, code, message === undefined ? undefined : { message });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** A path id, or 404 with the resource's not-found code (a malformed id names nothing). */
export function pathId(value: string, code: string): string {
  if (!UUID.test(value)) throw fail(404, code);
  return value;
}

// ---------------------------------------------------------------------------------------------
// bodies and queries: the shape only; the use cases check the values.

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);
const id = z.string().max(64);

export const statusQuery = z.strictObject({ deliveryId: id.optional() });
export const heartbeatBody = z.strictObject({
  lat,
  lng,
  accuracyMetres: z.number().min(0).max(100_000).optional(),
  deliveryId: id.nullable().optional(),
});
export const emergencyBody = z.strictObject({
  lat: lat.optional(),
  lng: lng.optional(),
  accuracyMetres: z.number().min(0).max(100_000).optional(),
  deliveryId: id.nullable().optional(),
});
export const emptyBody = z.strictObject({});
export const contactBody = z.strictObject({
  name: z.string().max(200),
  phone: z.string().max(40),
  relation: z.string().max(80).nullable().optional(),
});
export const startCheckInBody = z.strictObject({ deliveryId: id.nullable().optional() });
export const reportBody = z.strictObject({
  deliveryId: id,
  stop: z.enum(['pickup', 'dropoff']),
  kind: z.string().max(40),
  note: z.string().max(2000).nullable().optional(),
  avoid: z.boolean(),
});
export const alertsQuery = z.strictObject({
  status: z.enum(['active', 'closed', 'shadow']).optional(),
  kind: z.string().max(40).optional(),
});
export const resolveBody = z.strictObject({ note: z.string().max(2000) });
export const reportsQuery = z.strictObject({
  status: z.enum(['new', 'reviewed', 'dismissed', 'all']).optional(),
});
export const reviewBody = z.strictObject({
  decision: z.enum(['reviewed', 'dismissed']),
  flagPlace: z.boolean(),
  note: z.string().max(2000).nullable().optional(),
});
export const zonesQuery = z.strictObject({
  active: z
    .enum(['true', 'false'])
    .transform((text) => text === 'true')
    .optional(),
});
export const createZoneBody = z.strictObject({
  serviceAreaCode: z.string().max(40).nullable().optional(),
  center: z.strictObject({ lat, lng }).nullable().optional(),
  radiusMetres: z.number().nullable().optional(),
  reason: z.string().max(600),
  until: z.string().max(40),
});

// ---------------------------------------------------------------------------------------------
// wire shapes

const iso = (instant: { toString(): string } | null): string | null =>
  instant === null ? null : instant.toString();

export function zoneWire(zone: SafetyZone): Wire.SafetyZone {
  return {
    id: zone.id,
    serviceAreaCode: zone.serviceAreaCode,
    center: zone.center === null ? null : { lat: zone.center.lat, lng: zone.center.lng },
    radiusMetres: zone.radiusMetres,
    reason: zone.reason,
    startsAt: zone.startsAt.toString(),
    until: zone.until.toString(),
    endedAt: iso(zone.endedAt),
    createdBy: zone.createdBy,
    endedBy: zone.endedBy,
  };
}

export function contactWire(contact: EmergencyContactRecord): Wire.EmergencyContact {
  return {
    name: contact.name,
    phone: contact.phone,
    relation: contact.relation,
    updatedAt: contact.updatedAt.toString(),
  };
}

export function courierAlertWire(alert: Alert): Wire.CourierAlert {
  return {
    id: alert.id,
    kind: alert.kind,
    status: alert.status,
    raisedAt: alert.raisedAt.toString(),
    courierSafeAt: iso(alert.courierSafeAt),
  };
}

export function checkInWire(checkIn: CheckIn): Wire.CourierCheckIn {
  return {
    id: checkIn.id,
    deliveryId: checkIn.deliveryId,
    reason: checkIn.reason,
    dueAt: checkIn.dueAt.toString(),
    intervalMinutes: checkIn.intervalMinutes,
    startedAt: checkIn.startedAt.toString(),
  };
}

export function statusWire(status: CourierStatus): Wire.CourierSafetyStatus {
  const { settings } = status;
  return {
    emergency: { enabled: settings.emergency.enabled, dialNumber: settings.emergency.dialNumber },
    heartbeatSeconds: settings.emergency.heartbeatSeconds,
    openEmergency: status.openEmergency === null ? null : courierAlertWire(status.openEmergency),
    pendingCheck: status.pendingCheck === null ? null : courierAlertWire(status.pendingCheck),
    checkIn: {
      required: status.checkIn.required,
      reason: status.checkIn.reason,
      active: status.checkIn.active === null ? null : checkInWire(status.checkIn.active),
    },
    notices: status.notices.map(zoneWire),
    reports: {
      enabled: status.reportKinds.length > 0,
      kinds: status.reportKinds as Wire.ReportKind[],
    },
    contact: status.contact === null ? null : contactWire(status.contact),
  };
}

export function courierReportWire(report: SafetyReport): Wire.CourierReport {
  return {
    id: report.id,
    kind: report.kind,
    stop: report.stop,
    place: report.place,
    avoid: report.avoidUntil !== null,
    avoidUntil: iso(report.avoidUntil),
    createdAt: report.createdAt.toString(),
  };
}

export function adminAlertWire(alert: Alert): Wire.AdminAlert {
  return {
    id: alert.id,
    kind: alert.kind,
    status: alert.status,
    shadow: alert.shadow,
    courierId: alert.courierId,
    deliveryId: alert.deliveryId,
    raisedAt: alert.raisedAt.toString(),
    lastPoint:
      alert.lastPoint === null
        ? null
        : {
            lat: alert.lastPoint.lat,
            lng: alert.lastPoint.lng,
            accuracyMetres: alert.lastPoint.accuracyMetres,
            at: alert.lastPoint.at.toString(),
          },
    courierSafeAt: iso(alert.courierSafeAt),
    acknowledgedBy: alert.acknowledgedBy,
    acknowledgedAt: iso(alert.acknowledgedAt),
    resolvedBy: alert.resolvedBy,
    resolvedAt: iso(alert.resolvedAt),
    resolutionNote: alert.resolutionNote,
    notifiedAt: iso(alert.notifiedAt),
  };
}

export function adminReportWire(report: SafetyReport): Wire.AdminReport {
  return {
    id: report.id,
    courierId: report.courierId,
    deliveryId: report.deliveryId,
    kind: report.kind,
    stop: report.stop,
    note: report.note,
    address: report.address,
    point: { lat: report.point.lat, lng: report.point.lng },
    avoid: report.avoidUntil !== null,
    avoidUntil: iso(report.avoidUntil),
    status: report.status,
    flagged: report.flaggedUntil !== null,
    flaggedUntil: iso(report.flaggedUntil),
    createdAt: report.createdAt.toString(),
    reviewedBy: report.reviewedBy,
    reviewedAt: iso(report.reviewedAt),
    reviewNote: report.reviewNote,
  };
}
