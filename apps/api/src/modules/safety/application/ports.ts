import type {
  CallContext,
  GeoPoint,
  MarketContext,
  MarketId,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type {
  Alert,
  AlertKind,
  AlertStatus,
  CheckIn,
  CourierPosition,
  ReportStatus,
  SafetyReport,
  SafetyZone,
} from '../domain/records';
import type { SafetySettings } from '../domain/settings';

export interface EmergencyContactRecord {
  readonly courierId: string;
  readonly name: string;
  readonly phone: string;
  readonly relation: string | null;
  readonly updatedAt: Temporal.Instant;
}

export interface AlertFilter {
  readonly statuses: readonly AlertStatus[];
  /** true: shadow alerts only; false: real ones only. */
  readonly shadow: boolean;
  readonly kind?: AlertKind;
  readonly limit: number;
}

export interface SafetySummaryCounts {
  readonly openAlerts: number;
  readonly openEmergencies: number;
  readonly newReports: number;
  readonly activeZones: number;
  readonly shadowAlertsToday: number;
}

/**
 * Safety's records of one Market. Every method runs inside the caller's unit of work. An update
 * is conditional on the stored version (`version - 1`): false when another write came first.
 */
export interface SafetyStore {
  insertAlert(market: MarketContext, alert: Alert): Promise<void>;
  updateAlert(market: MarketContext, alert: Alert): Promise<boolean>;
  findAlert(market: MarketContext, id: string): Promise<Alert | undefined>;
  /** The courier's active alerts (checking, open, acknowledged), newest first. */
  activeAlertsOf(market: MarketContext, courierId: string): Promise<Alert[]>;
  listAlerts(market: MarketContext, filter: AlertFilter): Promise<Alert[]>;
  /** Checking alerts whose answer time is at or before `now`. */
  unanswered(market: MarketContext, now: Temporal.Instant, limit: number): Promise<Alert[]>;
  /** Open or checking real alerts the on-call mail has not gone out for. */
  unnotified(market: MarketContext, limit: number): Promise<Alert[]>;

  /** Drops the shared position of closed alerts raised before `before`; answers how many. */
  clearClosedPoints(market: MarketContext, before: Temporal.Instant): Promise<number>;

  insertCheckIn(market: MarketContext, checkIn: CheckIn): Promise<void>;
  updateCheckIn(market: MarketContext, checkIn: CheckIn): Promise<boolean>;
  findCheckIn(market: MarketContext, id: string): Promise<CheckIn | undefined>;
  activeCheckInOf(market: MarketContext, courierId: string): Promise<CheckIn | undefined>;
  /** Active check-ins due before `before`. */
  overdueCheckIns(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<CheckIn[]>;

  insertReport(market: MarketContext, report: SafetyReport): Promise<void>;
  updateReport(market: MarketContext, report: SafetyReport): Promise<boolean>;
  findReport(market: MarketContext, id: string): Promise<SafetyReport | undefined>;
  listReports(
    market: MarketContext,
    status: ReportStatus | null,
    limit: number,
  ): Promise<SafetyReport[]>;
  /** The courier's reports whose avoid has not lapsed at `now`. */
  avoidsOf(
    market: MarketContext,
    courierId: string,
    now: Temporal.Instant,
  ): Promise<SafetyReport[]>;
  /** Reports of a service area with an avoid or a flag still in force at `now`. */
  placesIn(
    market: MarketContext,
    serviceAreaCode: string,
    now: Temporal.Instant,
  ): Promise<SafetyReport[]>;

  insertZone(market: MarketContext, zone: SafetyZone): Promise<void>;
  updateZone(market: MarketContext, zone: SafetyZone): Promise<boolean>;
  findZone(market: MarketContext, id: string): Promise<SafetyZone | undefined>;
  /** Zones in force at `now` (active true), or ended or lapsed ones, newest first. */
  listZones(
    market: MarketContext,
    active: boolean,
    now: Temporal.Instant,
    limit: number,
  ): Promise<SafetyZone[]>;

  findContact(
    market: MarketContext,
    courierId: string,
  ): Promise<EmergencyContactRecord | undefined>;
  saveContact(market: MarketContext, contact: EmergencyContactRecord): Promise<void>;
  deleteContact(market: MarketContext, courierId: string): Promise<boolean>;

  findPosition(market: MarketContext, courierId: string): Promise<CourierPosition | undefined>;
  savePosition(market: MarketContext, position: CourierPosition): Promise<void>;
  /** Positions of couriers on a job recorded at or after `since`. */
  positionsOnJob(
    market: MarketContext,
    since: Temporal.Instant,
    limit: number,
  ): Promise<CourierPosition[]>;
  /** Deletes positions recorded before `before`; answers how many. */
  purgePositions(market: MarketContext, before: Temporal.Instant): Promise<number>;

  summary(
    market: MarketContext,
    now: Temporal.Instant,
    dayStart: Temporal.Instant,
  ): Promise<SafetySummaryCounts>;
}
export const SAFETY_STORE = Symbol('SafetyStore');

export interface SafetyStopView {
  readonly address: string;
  readonly suburb: string | null;
  readonly postcode: string;
  readonly point: GeoPoint;
}

export interface CourierDelivery {
  readonly status: string;
  readonly serviceAreaCode: string;
  readonly pickup: SafetyStopView;
  readonly dropoff: SafetyStopView;
}

/** The signed-in courier's own delivery (delivery's `DeliverySafetyView`); undefined otherwise. */
export interface CourierDeliveries {
  ownDelivery(context: CallContext, deliveryId: string): Promise<CourierDelivery | undefined>;
}
export const COURIER_DELIVERIES = Symbol('CourierDeliveries');

export interface SafetySettingsProvider {
  get(marketId: MarketId): SafetySettings;
}
export const SAFETY_SETTINGS = Symbol('SafetySettingsProvider');

/** Sends the on-call mail of an alert: ids, kind and a panel link only. Throws on failure. */
export interface OnCallNotifier {
  notify(market: MarketContext, settings: SafetySettings, alert: Alert): Promise<void>;
}
export const ON_CALL_NOTIFIER = Symbol('OnCallNotifier');
