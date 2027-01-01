import { parsePlainText, Temporal, type GeoPoint } from '@mondapac-drive/shared-kernel';
import { SafetyDomainError } from './errors';
import { distanceMetres } from './geo';
import type { SafetySettings } from './settings';

// The records of courier safety (package 91). Pure rules; the use cases load and store them.
// Fair Work (handoff 89 rule 5): nothing here scores, ranks or penalises a courier; every signal
// goes to a person in ops.

export const ALERT_KINDS = ['emergency', 'missed-check-in', 'long-stop'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const ALERT_STATUSES = [
  'checking',
  'open',
  'acknowledged',
  'resolved',
  'cancelled',
] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
/** Statuses ops still has to act on (or, for checking, the courier). */
export const ACTIVE_ALERT_STATUSES: readonly AlertStatus[] = ['checking', 'open', 'acknowledged'];

export const REPORT_KINDS = [
  'aggressive-person',
  'harassment',
  'dangerous-animal',
  'unsafe-access',
  'unsafe-area',
  'other',
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const REPORT_STATUSES = ['new', 'reviewed', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export type StopKind = 'pickup' | 'dropoff';
export type CheckInReason = 'night' | 'flagged-address';
export const CHECK_IN_STATUSES = ['active', 'ended', 'missed'] as const;
export type CheckInStatus = (typeof CHECK_IN_STATUSES)[number];

export interface SharedPoint extends GeoPoint {
  readonly accuracyMetres: number | null;
  readonly at: Temporal.Instant;
}

export interface Alert {
  readonly id: string;
  readonly kind: AlertKind;
  readonly status: AlertStatus;
  readonly shadow: boolean;
  readonly courierId: string;
  readonly deliveryId: string | null;
  readonly raisedAt: Temporal.Instant;
  /** When a checking alert opens to ops if the courier has not answered. */
  readonly answerBy: Temporal.Instant | null;
  readonly lastPoint: SharedPoint | null;
  readonly courierSafeAt: Temporal.Instant | null;
  readonly acknowledgedBy: string | null;
  readonly acknowledgedAt: Temporal.Instant | null;
  readonly resolvedBy: string | null;
  readonly resolvedAt: Temporal.Instant | null;
  readonly resolutionNote: string | null;
  readonly notifiedAt: Temporal.Instant | null;
  readonly version: number;
}

export const isActive = (alert: Alert): boolean => ACTIVE_ALERT_STATUSES.includes(alert.status);

export function newAlert(input: {
  readonly id: string;
  readonly kind: AlertKind;
  readonly courierId: string;
  readonly deliveryId: string | null;
  readonly now: Temporal.Instant;
  readonly point: SharedPoint | null;
  readonly shadow?: boolean;
  /** A long stop first asks the courier for this many minutes. */
  readonly answerMinutes?: number;
}): Alert {
  const checking = input.answerMinutes !== undefined && input.shadow !== true;
  return {
    id: input.id,
    kind: input.kind,
    status: checking ? 'checking' : 'open',
    shadow: input.shadow === true,
    courierId: input.courierId,
    deliveryId: input.deliveryId,
    raisedAt: input.now,
    answerBy: checking ? input.now.add({ minutes: input.answerMinutes }) : null,
    lastPoint: input.point,
    courierSafeAt: null,
    acknowledgedBy: null,
    acknowledgedAt: null,
    resolvedBy: null,
    resolvedAt: null,
    resolutionNote: null,
    notifiedAt: null,
    version: 1,
  };
}

const bump = (alert: Alert, change: Partial<Alert>): Alert => ({
  ...alert,
  ...change,
  version: alert.version + 1,
});

function refuse(code: string, message: string): never {
  throw new SafetyDomainError(code, message);
}

/** The courier answered "I'm OK" to a long-stop check: cancelled while checking. */
export function answeredOk(alert: Alert, now: Temporal.Instant): Alert {
  if (alert.status !== 'checking') refuse('safety.alert-state', 'The check is no longer open');
  // Closed: the shared position goes with it (privacy), as on resolve.
  return bump(alert, { status: 'cancelled', courierSafeAt: now, resolvedAt: now, lastPoint: null });
}

/** A checking alert whose answer time passed opens to ops. */
export function openUnanswered(alert: Alert, now: Temporal.Instant): Alert | undefined {
  if (alert.status !== 'checking' || alert.answerBy === null) return undefined;
  return Temporal.Instant.compare(now, alert.answerBy) >= 0
    ? bump(alert, { status: 'open', answerBy: null })
    : undefined;
}

/** The courier says they are safe now: noted; ops still close the alert. */
export function markedSafe(alert: Alert, now: Temporal.Instant): Alert {
  if (!isActive(alert)) refuse('safety.alert-state', 'The alert is closed');
  return alert.courierSafeAt === null ? bump(alert, { courierSafeAt: now }) : alert;
}

export function acknowledged(alert: Alert, by: string, now: Temporal.Instant): Alert {
  if (alert.shadow) refuse('safety.alert-shadow', 'A shadow alert needs no action');
  if (alert.status !== 'open' && alert.status !== 'checking') {
    refuse('safety.alert-state', 'Only an open alert can be acknowledged');
  }
  return bump(alert, {
    status: 'acknowledged',
    answerBy: null,
    acknowledgedBy: by,
    acknowledgedAt: now,
  });
}

export function resolved(alert: Alert, by: string, note: string, now: Temporal.Instant): Alert {
  if (alert.shadow) refuse('safety.alert-shadow', 'A shadow alert needs no action');
  if (!isActive(alert)) refuse('safety.alert-state', 'The alert is closed already');
  const text = note.trim();
  if (text.length === 0 || text.length > 1000 || !parsePlainText(text).ok) {
    refuse('safety.note-invalid', 'A resolution note of 1 to 1000 characters is required');
  }
  return bump(alert, {
    status: 'resolved',
    answerBy: null,
    resolvedBy: by,
    resolvedAt: now,
    resolutionNote: text,
    // The shared position is kept only while the alert is open (privacy).
    lastPoint: null,
  });
}

/** A newer position while the alert is active. */
export function withPoint(alert: Alert, point: SharedPoint): Alert {
  return isActive(alert) ? bump(alert, { lastPoint: point }) : alert;
}

// ---------------------------------------------------------------------------------------------

export interface CheckIn {
  readonly id: string;
  readonly courierId: string;
  readonly deliveryId: string | null;
  readonly reason: CheckInReason;
  readonly status: CheckInStatus;
  readonly intervalMinutes: number;
  readonly dueAt: Temporal.Instant;
  readonly startedAt: Temporal.Instant;
  readonly endedAt: Temporal.Instant | null;
  readonly version: number;
}

export function newCheckIn(input: {
  readonly id: string;
  readonly courierId: string;
  readonly deliveryId: string | null;
  readonly reason: CheckInReason;
  readonly intervalMinutes: number;
  readonly now: Temporal.Instant;
}): CheckIn {
  return {
    id: input.id,
    courierId: input.courierId,
    deliveryId: input.deliveryId,
    reason: input.reason,
    status: 'active',
    intervalMinutes: input.intervalMinutes,
    dueAt: input.now.add({ minutes: input.intervalMinutes }),
    startedAt: input.now,
    endedAt: null,
    version: 1,
  };
}

export function checkedIn(checkIn: CheckIn, now: Temporal.Instant): CheckIn {
  if (checkIn.status !== 'active') refuse('safety.check-in-state', 'The check-in has ended');
  return {
    ...checkIn,
    dueAt: now.add({ minutes: checkIn.intervalMinutes }),
    version: checkIn.version + 1,
  };
}

export function endedCheckIn(checkIn: CheckIn, now: Temporal.Instant): CheckIn {
  if (checkIn.status !== 'active') return checkIn;
  return { ...checkIn, status: 'ended', endedAt: now, version: checkIn.version + 1 };
}

/** An active check-in past its due time and the grace minutes is missed. */
export function missedCheckIn(
  checkIn: CheckIn,
  graceMinutes: number,
  now: Temporal.Instant,
): CheckIn | undefined {
  if (checkIn.status !== 'active') return undefined;
  const late = Temporal.Instant.compare(now, checkIn.dueAt.add({ minutes: graceMinutes })) >= 0;
  return late
    ? { ...checkIn, status: 'missed', endedAt: now, version: checkIn.version + 1 }
    : undefined;
}

// ---------------------------------------------------------------------------------------------

export interface SafetyReport {
  readonly id: string;
  readonly courierId: string;
  readonly deliveryId: string;
  readonly kind: ReportKind;
  readonly stop: StopKind;
  readonly note: string | null;
  readonly address: string;
  /** Suburb and postcode: what the courier is shown back. */
  readonly place: string;
  readonly serviceAreaCode: string;
  readonly point: GeoPoint;
  readonly avoidUntil: Temporal.Instant | null;
  readonly status: ReportStatus;
  readonly flaggedUntil: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
  readonly reviewedBy: string | null;
  readonly reviewedAt: Temporal.Instant | null;
  readonly reviewNote: string | null;
  readonly version: number;
}

export const avoids = (report: SafetyReport, now: Temporal.Instant): boolean =>
  report.avoidUntil !== null && Temporal.Instant.compare(now, report.avoidUntil) < 0;

export const flagged = (report: SafetyReport, now: Temporal.Instant): boolean =>
  report.flaggedUntil !== null && Temporal.Instant.compare(now, report.flaggedUntil) < 0;

export function reviewedReport(
  report: SafetyReport,
  input: {
    readonly decision: 'reviewed' | 'dismissed';
    readonly flagPlace: boolean;
    readonly note: string | null;
    readonly by: string;
    readonly now: Temporal.Instant;
    readonly flagDays: number;
  },
): SafetyReport {
  if (report.status !== 'new') refuse('safety.report-state', 'The report was reviewed already');
  const note = input.note?.trim() ?? '';
  if (note.length > 1000 || (note.length > 0 && !parsePlainText(note).ok))
    refuse('safety.note-invalid', 'A note is at most 1000 characters');
  return {
    ...report,
    status: input.decision,
    // The courier's own "don't send me there" stays whatever ops decide (it is their choice).
    flaggedUntil: input.flagPlace ? input.now.add({ hours: input.flagDays * 24 }) : null,
    reviewedBy: input.by,
    reviewedAt: input.now,
    reviewNote: note.length > 0 ? note : null,
    version: report.version + 1,
  };
}

export function withdrawnAvoid(report: SafetyReport): SafetyReport {
  return report.avoidUntil === null
    ? report
    : { ...report, avoidUntil: null, version: report.version + 1 };
}

// ---------------------------------------------------------------------------------------------

export interface SafetyZone {
  readonly id: string;
  readonly serviceAreaCode: string | null;
  readonly center: GeoPoint | null;
  readonly radiusMetres: number | null;
  readonly reason: string;
  readonly startsAt: Temporal.Instant;
  readonly until: Temporal.Instant;
  readonly endedAt: Temporal.Instant | null;
  readonly createdBy: string;
  readonly endedBy: string | null;
  readonly version: number;
}

export const zoneHolds = (zone: SafetyZone, now: Temporal.Instant): boolean =>
  zone.endedAt === null &&
  Temporal.Instant.compare(zone.startsAt, now) <= 0 &&
  Temporal.Instant.compare(now, zone.until) < 0;

/** Whether a point is in a circle zone; an area zone never holds a point by itself. */
export function inZone(zone: SafetyZone, point: GeoPoint, extraMetres = 0): boolean {
  if (zone.center === null || zone.radiusMetres === null) return false;
  return distanceMetres(zone.center, point) <= zone.radiusMetres + extraMetres;
}

export const MAX_ZONE_RADIUS_METRES = 50_000;

export function newZone(input: {
  readonly id: string;
  readonly serviceAreaCode: string | null;
  readonly center: GeoPoint | null;
  readonly radiusMetres: number | null;
  readonly reason: string;
  readonly until: Temporal.Instant;
  readonly by: string;
  readonly now: Temporal.Instant;
  readonly maxHours: number;
  readonly areas: readonly string[];
}): SafetyZone {
  const reason = input.reason.trim();
  if (reason.length === 0 || reason.length > 300) {
    refuse('safety.zone-invalid', 'A reason of 1 to 300 characters is required');
  }
  const area = input.serviceAreaCode !== null;
  const circle = input.center !== null || input.radiusMetres !== null;
  if (area === circle) refuse('safety.zone-invalid', 'Name an area or a circle, not both');
  if (area && !input.areas.includes(input.serviceAreaCode)) {
    refuse('safety.zone-invalid', 'Unknown service area');
  }
  if (
    circle &&
    (input.center === null ||
      input.radiusMetres === null ||
      !Number.isInteger(input.radiusMetres) ||
      input.radiusMetres < 10 ||
      input.radiusMetres > MAX_ZONE_RADIUS_METRES)
  ) {
    refuse('safety.zone-invalid', 'A circle needs a centre and a radius of 10 to 50 000 metres');
  }
  if (Temporal.Instant.compare(input.until, input.now) <= 0) {
    refuse('safety.zone-invalid', 'The end must be in the future');
  }
  if (Temporal.Instant.compare(input.until, input.now.add({ hours: input.maxHours })) > 0) {
    refuse('safety.zone-too-long', `A zone lasts at most ${input.maxHours} hours`);
  }
  return {
    id: input.id,
    serviceAreaCode: input.serviceAreaCode,
    center: input.center,
    radiusMetres: input.radiusMetres,
    reason,
    startsAt: input.now,
    until: input.until,
    endedAt: null,
    createdBy: input.by,
    endedBy: null,
    version: 1,
  };
}

export function endedZone(zone: SafetyZone, by: string, now: Temporal.Instant): SafetyZone {
  if (!zoneHolds(zone, now)) refuse('safety.zone-state', 'The zone has ended');
  return { ...zone, endedAt: now, endedBy: by, version: zone.version + 1 };
}

// ---------------------------------------------------------------------------------------------

/**
 * The latest position a courier shared with safety (one row a courier, overwritten), with the
 * point where they have stood still since `stillSince` and the stops of their job.
 */
export interface CourierPosition {
  readonly courierId: string;
  readonly deliveryId: string | null;
  readonly point: GeoPoint;
  readonly accuracyMetres: number | null;
  readonly recordedAt: Temporal.Instant;
  readonly anchor: GeoPoint;
  readonly stillSince: Temporal.Instant;
  readonly stops: readonly GeoPoint[];
  /** When a long stop was raised for this still period; null until then. */
  readonly longStopAt: Temporal.Instant | null;
}

/** The next position: the anchor moves when the courier left its radius. */
export function nextPosition(
  previous: CourierPosition | undefined,
  input: {
    readonly courierId: string;
    readonly deliveryId: string | null;
    readonly point: GeoPoint;
    readonly accuracyMetres: number | null;
    readonly now: Temporal.Instant;
    readonly stops: readonly GeoPoint[];
  },
  stillRadiusMetres: number,
): CourierPosition {
  const moved =
    previous === undefined ||
    previous.deliveryId !== input.deliveryId ||
    distanceMetres(previous.anchor, input.point) > stillRadiusMetres;
  return {
    courierId: input.courierId,
    deliveryId: input.deliveryId,
    point: input.point,
    accuracyMetres: input.accuracyMetres,
    recordedAt: input.now,
    anchor: moved ? input.point : previous.anchor,
    stillSince: moved ? input.now : previous.stillSince,
    stops: input.stops,
    longStopAt: moved ? null : previous.longStopAt,
  };
}

/**
 * Whether a courier on a job has stood still off its stops for the settings' minutes, judged
 * by a fresh position (a stale one says nothing: the app may simply be closed).
 */
export function isLongStop(
  position: CourierPosition,
  settings: SafetySettings['longStop'],
  now: Temporal.Instant,
  freshSeconds: number,
): boolean {
  if (position.deliveryId === null || position.longStopAt !== null) return false;
  if (Temporal.Instant.compare(now, position.recordedAt.add({ seconds: freshSeconds })) > 0) {
    return false;
  }
  const still = Temporal.Instant.compare(
    now,
    position.stillSince.add({ minutes: settings.stillMinutes }),
  );
  if (still < 0) return false;
  return position.stops.every(
    (stop) => distanceMetres(stop, position.anchor) > settings.stopRadiusMetres,
  );
}
