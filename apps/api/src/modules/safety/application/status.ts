import type { CallContext, GeoPoint, Temporal } from '@mondapac-drive/shared-kernel';
import { distanceMetres } from '../domain/geo';
import { isNight } from '../domain/night';
import {
  flagged,
  inZone,
  REPORT_KINDS,
  type Alert,
  type CheckIn,
  type CheckInReason,
  type SafetyZone,
} from '../domain/records';
import type { SafetySettings } from '../domain/settings';
import type { SafetyDependencies } from './dependencies';
import type { CourierDelivery, EmergencyContactRecord } from './ports';

// What the courier app is told (GET /safety/courier/status and the heartbeat's answer).

/** Delivery statuses during which the courier is on the job. */
export const ON_JOB = new Set(['ASSIGNED', 'AT_PICKUP', 'PICKED_UP', 'AT_DROPOFF', 'RETURNING']);

export interface CourierStatus {
  readonly settings: SafetySettings;
  readonly openEmergency: Alert | null;
  readonly pendingCheck: Alert | null;
  readonly checkIn: {
    readonly required: boolean;
    readonly reason: CheckInReason | null;
    readonly active: CheckIn | null;
  };
  readonly notices: readonly SafetyZone[];
  readonly reportKinds: readonly string[];
  readonly contact: EmergencyContactRecord | null;
}

/**
 * Why a delivery needs a check-in timer now: at night (the Market's zone), or a stop near a
 * place ops flagged. Null when it needs none, or when check-ins are not `on`.
 */
export async function checkInReasonFor(
  deps: SafetyDependencies,
  context: CallContext,
  settings: SafetySettings,
  delivery: CourierDelivery,
  now: Temporal.Instant,
): Promise<CheckInReason | null> {
  if (settings.checkIn.state !== 'on' || !ON_JOB.has(delivery.status)) return null;
  const { nightStart, nightEnd } = settings.checkIn;
  if (isNight(now, settings.timeZone, nightStart, nightEnd)) return 'night';
  if (!settings.checkIn.flaggedPlaces) return null;
  const places = await deps.store.placesIn(context.market, delivery.serviceAreaCode, now);
  const near = places.some(
    (report) =>
      flagged(report, now) &&
      [delivery.pickup.point, delivery.dropoff.point].some(
        (stop) => distanceMetres(stop, report.point) <= settings.reports.flagRadiusMetres,
      ),
  );
  return near ? 'flagged-address' : null;
}

/** The zones a courier is in or near: area zones of their job's area, circles near their point. */
export function noticesFor(
  zones: readonly SafetyZone[],
  settings: SafetySettings,
  point: GeoPoint | null,
  serviceAreaCode: string | null,
): SafetyZone[] {
  if (!settings.zones.enabled) return [];
  return zones.filter((zone) =>
    zone.serviceAreaCode !== null
      ? zone.serviceAreaCode === serviceAreaCode
      : point !== null && inZone(zone, point, settings.zones.noticeRadiusMetres),
  );
}

/** Reads the courier's status in the open unit. */
export async function courierStatus(
  deps: SafetyDependencies,
  context: CallContext,
  courierId: string,
  input: {
    readonly delivery: CourierDelivery | undefined;
    readonly point: GeoPoint | null;
    readonly now: Temporal.Instant;
  },
): Promise<CourierStatus> {
  const { market } = context;
  const settings = deps.settings.get(market.marketId);
  const alerts = (await deps.store.activeAlertsOf(market, courierId)).filter((a) => !a.shadow);
  const active = await deps.store.activeCheckInOf(market, courierId);
  const reason =
    input.delivery === undefined
      ? null
      : await checkInReasonFor(deps, context, settings, input.delivery, input.now);
  const point = input.point ?? (await deps.store.findPosition(market, courierId))?.point ?? null;
  const zones = settings.zones.enabled
    ? await deps.store.listZones(market, true, input.now, 100)
    : [];
  return {
    settings,
    openEmergency: alerts.find((a) => a.kind === 'emergency') ?? null,
    pendingCheck: alerts.find((a) => a.kind === 'long-stop' && a.status === 'checking') ?? null,
    checkIn: { required: reason !== null, reason, active: active ?? null },
    notices: noticesFor(zones, settings, point, input.delivery?.serviceAreaCode ?? null),
    reportKinds: settings.reports.enabled ? REPORT_KINDS : [],
    contact: (await deps.store.findContact(market, courierId)) ?? null,
  };
}

/** A distance check used by the dispatch rules. */
export const within = (a: GeoPoint, b: GeoPoint, metres: number): boolean =>
  distanceMetres(a, b) <= metres;
