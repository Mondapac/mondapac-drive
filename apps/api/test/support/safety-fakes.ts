import { Temporal } from '@mondapac-drive/shared-kernel';
import type { MarketContext } from '@mondapac-drive/shared-kernel';
import type {
  AlertFilter,
  EmergencyContactRecord,
  SafetyStore,
  SafetySummaryCounts,
} from '../../src/modules/safety/application/ports';
import {
  ACTIVE_ALERT_STATUSES,
  zoneHolds,
  type Alert,
  type CheckIn,
  type CourierPosition,
  type ReportStatus,
  type SafetyReport,
  type SafetyZone,
} from '../../src/modules/safety/domain/records';

const before = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b) < 0;
const atOrBefore = (a: Temporal.Instant, b: Temporal.Instant) =>
  Temporal.Instant.compare(a, b) <= 0;

/** {@link SafetyStore} in memory, one Market (tests). Updates are conditional on the version. */
export class InMemorySafetyStore implements SafetyStore {
  readonly alerts = new Map<string, Alert>();
  readonly checkIns = new Map<string, CheckIn>();
  readonly reports = new Map<string, SafetyReport>();
  readonly zones = new Map<string, SafetyZone>();
  readonly contacts = new Map<string, EmergencyContactRecord>();
  readonly positions = new Map<string, CourierPosition>();

  private static conditional<T extends { id: string; version: number }>(
    map: Map<string, T>,
    next: T,
  ): Promise<boolean> {
    const stored = map.get(next.id);
    if (stored === undefined || stored.version !== next.version - 1) return Promise.resolve(false);
    map.set(next.id, next);
    return Promise.resolve(true);
  }

  insertAlert(_m: MarketContext, alert: Alert) {
    this.alerts.set(alert.id, alert);
    return Promise.resolve();
  }
  updateAlert(_m: MarketContext, alert: Alert) {
    return InMemorySafetyStore.conditional(this.alerts, alert);
  }
  findAlert(_m: MarketContext, id: string) {
    return Promise.resolve(this.alerts.get(id));
  }
  activeAlertsOf(_m: MarketContext, courierId: string) {
    return Promise.resolve(
      [...this.alerts.values()]
        .filter((a) => a.courierId === courierId && ACTIVE_ALERT_STATUSES.includes(a.status))
        .reverse(),
    );
  }
  listAlerts(_m: MarketContext, filter: AlertFilter) {
    return Promise.resolve(
      [...this.alerts.values()]
        .filter(
          (a) =>
            filter.statuses.includes(a.status) &&
            a.shadow === filter.shadow &&
            (filter.kind === undefined || a.kind === filter.kind),
        )
        .reverse()
        .slice(0, filter.limit),
    );
  }
  unanswered(_m: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.alerts.values()]
        .filter(
          (a) => a.status === 'checking' && a.answerBy !== null && atOrBefore(a.answerBy, now),
        )
        .slice(0, limit),
    );
  }
  unnotified(_m: MarketContext, limit: number) {
    return Promise.resolve(
      [...this.alerts.values()]
        .filter(
          (a) => !a.shadow && a.notifiedAt === null && ['open', 'checking'].includes(a.status),
        )
        .slice(0, limit),
    );
  }

  clearClosedPoints(_m: MarketContext, cutoff: Temporal.Instant) {
    let count = 0;
    for (const alert of this.alerts.values()) {
      if (
        !ACTIVE_ALERT_STATUSES.includes(alert.status) &&
        alert.lastPoint !== null &&
        before(alert.raisedAt, cutoff)
      ) {
        this.alerts.set(alert.id, { ...alert, lastPoint: null });
        count += 1;
      }
    }
    return Promise.resolve(count);
  }

  insertCheckIn(_m: MarketContext, checkIn: CheckIn) {
    this.checkIns.set(checkIn.id, checkIn);
    return Promise.resolve();
  }
  updateCheckIn(_m: MarketContext, checkIn: CheckIn) {
    return InMemorySafetyStore.conditional(this.checkIns, checkIn);
  }
  findCheckIn(_m: MarketContext, id: string) {
    return Promise.resolve(this.checkIns.get(id));
  }
  activeCheckInOf(_m: MarketContext, courierId: string) {
    return Promise.resolve(
      [...this.checkIns.values()].find((c) => c.courierId === courierId && c.status === 'active'),
    );
  }
  overdueCheckIns(_m: MarketContext, cutoff: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.checkIns.values()]
        .filter((c) => c.status === 'active' && before(c.dueAt, cutoff))
        .slice(0, limit),
    );
  }

  insertReport(_m: MarketContext, report: SafetyReport) {
    this.reports.set(report.id, report);
    return Promise.resolve();
  }
  updateReport(_m: MarketContext, report: SafetyReport) {
    return InMemorySafetyStore.conditional(this.reports, report);
  }
  findReport(_m: MarketContext, id: string) {
    return Promise.resolve(this.reports.get(id));
  }
  listReports(_m: MarketContext, status: ReportStatus | null, limit: number) {
    return Promise.resolve(
      [...this.reports.values()]
        .filter((r) => status === null || r.status === status)
        .reverse()
        .slice(0, limit),
    );
  }
  avoidsOf(_m: MarketContext, courierId: string, now: Temporal.Instant) {
    return Promise.resolve(
      [...this.reports.values()].filter(
        (r) => r.courierId === courierId && r.avoidUntil !== null && before(now, r.avoidUntil),
      ),
    );
  }
  placesIn(_m: MarketContext, serviceAreaCode: string, now: Temporal.Instant) {
    return Promise.resolve(
      [...this.reports.values()].filter(
        (r) =>
          r.serviceAreaCode === serviceAreaCode &&
          ((r.avoidUntil !== null && before(now, r.avoidUntil)) ||
            (r.flaggedUntil !== null && before(now, r.flaggedUntil))),
      ),
    );
  }

  insertZone(_m: MarketContext, zone: SafetyZone) {
    this.zones.set(zone.id, zone);
    return Promise.resolve();
  }
  updateZone(_m: MarketContext, zone: SafetyZone) {
    return InMemorySafetyStore.conditional(this.zones, zone);
  }
  findZone(_m: MarketContext, id: string) {
    return Promise.resolve(this.zones.get(id));
  }
  listZones(_m: MarketContext, active: boolean, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.zones.values()]
        .filter((z) => zoneHolds(z, now) === active)
        .reverse()
        .slice(0, limit),
    );
  }

  findContact(_m: MarketContext, courierId: string) {
    return Promise.resolve(this.contacts.get(courierId));
  }
  saveContact(_m: MarketContext, contact: EmergencyContactRecord) {
    this.contacts.set(contact.courierId, contact);
    return Promise.resolve();
  }
  deleteContact(_m: MarketContext, courierId: string) {
    return Promise.resolve(this.contacts.delete(courierId));
  }

  findPosition(_m: MarketContext, courierId: string) {
    return Promise.resolve(this.positions.get(courierId));
  }
  savePosition(_m: MarketContext, position: CourierPosition) {
    this.positions.set(position.courierId, position);
    return Promise.resolve();
  }
  positionsOnJob(_m: MarketContext, since: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.positions.values()]
        .filter((p) => p.deliveryId !== null && atOrBefore(since, p.recordedAt))
        .slice(0, limit),
    );
  }
  purgePositions(_m: MarketContext, cutoff: Temporal.Instant) {
    let count = 0;
    for (const [id, p] of this.positions) {
      if (before(p.recordedAt, cutoff)) {
        this.positions.delete(id);
        count += 1;
      }
    }
    return Promise.resolve(count);
  }

  summary(
    _m: MarketContext,
    now: Temporal.Instant,
    dayStart: Temporal.Instant,
  ): Promise<SafetySummaryCounts> {
    const alerts = [...this.alerts.values()];
    return Promise.resolve({
      openAlerts: alerts.filter((a) => !a.shadow && ACTIVE_ALERT_STATUSES.includes(a.status))
        .length,
      openEmergencies: alerts.filter(
        (a) => !a.shadow && a.kind === 'emergency' && ACTIVE_ALERT_STATUSES.includes(a.status),
      ).length,
      newReports: [...this.reports.values()].filter((r) => r.status === 'new').length,
      activeZones: [...this.zones.values()].filter((z) => zoneHolds(z, now)).length,
      shadowAlertsToday: alerts.filter((a) => a.shadow && atOrBefore(dayStart, a.raisedAt)).length,
    });
  }
}
