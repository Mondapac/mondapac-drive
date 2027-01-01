import { Temporal, type GeoPoint, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  AlertFilter,
  EmergencyContactRecord,
  SafetyStore,
  SafetySummaryCounts,
} from '../application/ports';
import type {
  Alert,
  AlertKind,
  AlertStatus,
  CheckIn,
  CheckInReason,
  CheckInStatus,
  CourierPosition,
  ReportKind,
  ReportStatus,
  SafetyReport,
  SafetyZone,
  StopKind,
} from '../domain/records';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeDate = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);
const maybeInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

interface AlertRow {
  id: string;
  kind: string;
  status: string;
  shadow: boolean;
  courierId: string;
  deliveryId: string | null;
  raisedAt: Date;
  answerBy: Date | null;
  lastLat: number | null;
  lastLng: number | null;
  lastAccuracy: number | null;
  lastAt: Date | null;
  courierSafeAt: Date | null;
  acknowledgedBy: string | null;
  acknowledgedAt: Date | null;
  resolvedBy: string | null;
  resolvedAt: Date | null;
  resolutionNote: string | null;
  notifiedAt: Date | null;
  version: number;
}

function alertOf(row: AlertRow): Alert {
  return {
    id: row.id,
    kind: row.kind as AlertKind,
    status: row.status as AlertStatus,
    shadow: row.shadow,
    courierId: row.courierId,
    deliveryId: row.deliveryId,
    raisedAt: toInstant(row.raisedAt),
    answerBy: maybeInstant(row.answerBy),
    lastPoint:
      row.lastLat === null || row.lastLng === null || row.lastAt === null
        ? null
        : {
            lat: row.lastLat,
            lng: row.lastLng,
            accuracyMetres: row.lastAccuracy,
            at: toInstant(row.lastAt),
          },
    courierSafeAt: maybeInstant(row.courierSafeAt),
    acknowledgedBy: row.acknowledgedBy,
    acknowledgedAt: maybeInstant(row.acknowledgedAt),
    resolvedBy: row.resolvedBy,
    resolvedAt: maybeInstant(row.resolvedAt),
    resolutionNote: row.resolutionNote,
    notifiedAt: maybeInstant(row.notifiedAt),
    version: row.version,
  };
}

function alertData(alert: Alert) {
  return {
    status: alert.status,
    answerBy: maybeDate(alert.answerBy),
    lastLat: alert.lastPoint?.lat ?? null,
    lastLng: alert.lastPoint?.lng ?? null,
    lastAccuracy: alert.lastPoint?.accuracyMetres ?? null,
    lastAt: alert.lastPoint === null ? null : toDate(alert.lastPoint.at),
    courierSafeAt: maybeDate(alert.courierSafeAt),
    acknowledgedBy: alert.acknowledgedBy,
    acknowledgedAt: maybeDate(alert.acknowledgedAt),
    resolvedBy: alert.resolvedBy,
    resolvedAt: maybeDate(alert.resolvedAt),
    resolutionNote: alert.resolutionNote,
    notifiedAt: maybeDate(alert.notifiedAt),
    version: alert.version,
  };
}

interface CheckInRow {
  id: string;
  courierId: string;
  deliveryId: string | null;
  reason: string;
  status: string;
  intervalMinutes: number;
  dueAt: Date;
  startedAt: Date;
  endedAt: Date | null;
  version: number;
}

const checkInOf = (row: CheckInRow): CheckIn => ({
  id: row.id,
  courierId: row.courierId,
  deliveryId: row.deliveryId,
  reason: row.reason as CheckInReason,
  status: row.status as CheckInStatus,
  intervalMinutes: row.intervalMinutes,
  dueAt: toInstant(row.dueAt),
  startedAt: toInstant(row.startedAt),
  endedAt: maybeInstant(row.endedAt),
  version: row.version,
});

interface ReportRow {
  id: string;
  courierId: string;
  deliveryId: string;
  kind: string;
  stop: string;
  note: string | null;
  address: string;
  place: string;
  serviceAreaCode: string;
  lat: number;
  lng: number;
  avoidUntil: Date | null;
  status: string;
  flaggedUntil: Date | null;
  createdAt: Date;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  version: number;
}

const reportOf = (row: ReportRow): SafetyReport => ({
  id: row.id,
  courierId: row.courierId,
  deliveryId: row.deliveryId,
  kind: row.kind as ReportKind,
  stop: row.stop as StopKind,
  note: row.note,
  address: row.address,
  place: row.place,
  serviceAreaCode: row.serviceAreaCode,
  point: { lat: row.lat, lng: row.lng },
  avoidUntil: maybeInstant(row.avoidUntil),
  status: row.status as ReportStatus,
  flaggedUntil: maybeInstant(row.flaggedUntil),
  createdAt: toInstant(row.createdAt),
  reviewedBy: row.reviewedBy,
  reviewedAt: maybeInstant(row.reviewedAt),
  reviewNote: row.reviewNote,
  version: row.version,
});

interface ZoneRow {
  id: string;
  serviceAreaCode: string | null;
  centerLat: number | null;
  centerLng: number | null;
  radiusMetres: number | null;
  reason: string;
  startsAt: Date;
  until: Date;
  endedAt: Date | null;
  createdBy: string;
  endedBy: string | null;
  version: number;
}

const zoneOf = (row: ZoneRow): SafetyZone => ({
  id: row.id,
  serviceAreaCode: row.serviceAreaCode,
  center:
    row.centerLat === null || row.centerLng === null
      ? null
      : { lat: row.centerLat, lng: row.centerLng },
  radiusMetres: row.radiusMetres,
  reason: row.reason,
  startsAt: toInstant(row.startsAt),
  until: toInstant(row.until),
  endedAt: maybeInstant(row.endedAt),
  createdBy: row.createdBy,
  endedBy: row.endedBy,
  version: row.version,
});

interface PositionRow {
  courierId: string;
  deliveryId: string | null;
  lat: number;
  lng: number;
  accuracy: number | null;
  recordedAt: Date;
  anchorLat: number;
  anchorLng: number;
  stillSince: Date;
  stops: unknown;
  longStopAt: Date | null;
}

function stopsOf(value: unknown): GeoPoint[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) =>
    Array.isArray(item) && typeof item[0] === 'number' && typeof item[1] === 'number'
      ? [{ lat: item[0], lng: item[1] }]
      : [],
  );
}

const positionOf = (row: PositionRow): CourierPosition => ({
  courierId: row.courierId,
  deliveryId: row.deliveryId,
  point: { lat: row.lat, lng: row.lng },
  accuracyMetres: row.accuracy,
  recordedAt: toInstant(row.recordedAt),
  anchor: { lat: row.anchorLat, lng: row.anchorLng },
  stillSince: toInstant(row.stillSince),
  stops: stopsOf(row.stops),
  longStopAt: maybeInstant(row.longStopAt),
});

const ACTIVE: AlertStatus[] = ['checking', 'open', 'acknowledged'];

/** {@link SafetyStore} on the `safety` schema, through the open unit's guarded client. */
export class PrismaSafetyStore implements SafetyStore {
  constructor(private readonly prisma: PrismaService) {}

  private scope(market: MarketContext) {
    return { marketId: market.marketId, tenantId: market.tenantId };
  }

  async insertAlert(market: MarketContext, alert: Alert): Promise<void> {
    await this.prisma.tx(market).safetyAlert.create({
      data: {
        ...this.scope(market),
        id: alert.id,
        kind: alert.kind,
        shadow: alert.shadow,
        courierId: alert.courierId,
        deliveryId: alert.deliveryId,
        raisedAt: toDate(alert.raisedAt),
        ...alertData(alert),
      },
    });
  }

  async updateAlert(market: MarketContext, alert: Alert): Promise<boolean> {
    const updated = await this.prisma.tx(market).safetyAlert.updateMany({
      where: { ...this.scope(market), id: alert.id, version: alert.version - 1 },
      data: alertData(alert),
    });
    return updated.count === 1;
  }

  async findAlert(market: MarketContext, id: string): Promise<Alert | undefined> {
    const row = await this.prisma
      .tx(market)
      .safetyAlert.findFirst({ where: { ...this.scope(market), id } });
    return row === null ? undefined : alertOf(row);
  }

  async activeAlertsOf(market: MarketContext, courierId: string): Promise<Alert[]> {
    const rows = await this.prisma.tx(market).safetyAlert.findMany({
      where: { ...this.scope(market), courierId, status: { in: ACTIVE } },
      orderBy: [{ raisedAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
    return rows.map(alertOf);
  }

  async listAlerts(market: MarketContext, filter: AlertFilter): Promise<Alert[]> {
    const rows = await this.prisma.tx(market).safetyAlert.findMany({
      where: {
        ...this.scope(market),
        status: { in: [...filter.statuses] },
        shadow: filter.shadow,
        ...(filter.kind === undefined ? {} : { kind: filter.kind }),
      },
      orderBy: [{ raisedAt: 'desc' }, { id: 'desc' }],
      take: filter.limit,
    });
    return rows.map(alertOf);
  }

  async unanswered(market: MarketContext, now: Temporal.Instant, limit: number): Promise<Alert[]> {
    const rows = await this.prisma.tx(market).safetyAlert.findMany({
      where: { ...this.scope(market), status: 'checking', answerBy: { lte: toDate(now) } },
      orderBy: { answerBy: 'asc' },
      take: limit,
    });
    return rows.map(alertOf);
  }

  async unnotified(market: MarketContext, limit: number): Promise<Alert[]> {
    const rows = await this.prisma.tx(market).safetyAlert.findMany({
      where: { ...this.scope(market), status: 'open', shadow: false, notifiedAt: null },
      orderBy: { raisedAt: 'asc' },
      take: limit,
    });
    return rows.map(alertOf);
  }

  private checkInData(checkIn: CheckIn) {
    return {
      status: checkIn.status,
      dueAt: toDate(checkIn.dueAt),
      endedAt: maybeDate(checkIn.endedAt),
      version: checkIn.version,
    };
  }

  async insertCheckIn(market: MarketContext, checkIn: CheckIn): Promise<void> {
    await this.prisma.tx(market).safetyCheckIn.create({
      data: {
        ...this.scope(market),
        id: checkIn.id,
        courierId: checkIn.courierId,
        deliveryId: checkIn.deliveryId,
        reason: checkIn.reason,
        intervalMinutes: checkIn.intervalMinutes,
        startedAt: toDate(checkIn.startedAt),
        ...this.checkInData(checkIn),
      },
    });
  }

  async updateCheckIn(market: MarketContext, checkIn: CheckIn): Promise<boolean> {
    const updated = await this.prisma.tx(market).safetyCheckIn.updateMany({
      where: { ...this.scope(market), id: checkIn.id, version: checkIn.version - 1 },
      data: this.checkInData(checkIn),
    });
    return updated.count === 1;
  }

  async findCheckIn(market: MarketContext, id: string): Promise<CheckIn | undefined> {
    const row = await this.prisma
      .tx(market)
      .safetyCheckIn.findFirst({ where: { ...this.scope(market), id } });
    return row === null ? undefined : checkInOf(row);
  }

  async activeCheckInOf(market: MarketContext, courierId: string): Promise<CheckIn | undefined> {
    const row = await this.prisma.tx(market).safetyCheckIn.findFirst({
      where: { ...this.scope(market), courierId, status: 'active' },
      orderBy: { startedAt: 'desc' },
    });
    return row === null ? undefined : checkInOf(row);
  }

  async overdueCheckIns(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<CheckIn[]> {
    const rows = await this.prisma.tx(market).safetyCheckIn.findMany({
      where: { ...this.scope(market), status: 'active', dueAt: { lt: toDate(before) } },
      orderBy: { dueAt: 'asc' },
      take: limit,
    });
    return rows.map(checkInOf);
  }

  private reportData(report: SafetyReport) {
    return {
      avoidUntil: maybeDate(report.avoidUntil),
      status: report.status,
      flaggedUntil: maybeDate(report.flaggedUntil),
      reviewedBy: report.reviewedBy,
      reviewedAt: maybeDate(report.reviewedAt),
      reviewNote: report.reviewNote,
      version: report.version,
    };
  }

  async insertReport(market: MarketContext, report: SafetyReport): Promise<void> {
    await this.prisma.tx(market).safetyReport.create({
      data: {
        ...this.scope(market),
        id: report.id,
        courierId: report.courierId,
        deliveryId: report.deliveryId,
        kind: report.kind,
        stop: report.stop,
        note: report.note,
        address: report.address.slice(0, 500),
        place: report.place.slice(0, 120),
        serviceAreaCode: report.serviceAreaCode,
        lat: report.point.lat,
        lng: report.point.lng,
        createdAt: toDate(report.createdAt),
        ...this.reportData(report),
      },
    });
  }

  async updateReport(market: MarketContext, report: SafetyReport): Promise<boolean> {
    const updated = await this.prisma.tx(market).safetyReport.updateMany({
      where: { ...this.scope(market), id: report.id, version: report.version - 1 },
      data: this.reportData(report),
    });
    return updated.count === 1;
  }

  async findReport(market: MarketContext, id: string): Promise<SafetyReport | undefined> {
    const row = await this.prisma
      .tx(market)
      .safetyReport.findFirst({ where: { ...this.scope(market), id } });
    return row === null ? undefined : reportOf(row);
  }

  async listReports(
    market: MarketContext,
    status: ReportStatus | null,
    limit: number,
  ): Promise<SafetyReport[]> {
    const rows = await this.prisma.tx(market).safetyReport.findMany({
      where: { ...this.scope(market), ...(status === null ? {} : { status }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(reportOf);
  }

  async avoidsOf(
    market: MarketContext,
    courierId: string,
    now: Temporal.Instant,
  ): Promise<SafetyReport[]> {
    const rows = await this.prisma.tx(market).safetyReport.findMany({
      where: { ...this.scope(market), courierId, avoidUntil: { gt: toDate(now) } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    return rows.map(reportOf);
  }

  async placesIn(
    market: MarketContext,
    serviceAreaCode: string,
    now: Temporal.Instant,
  ): Promise<SafetyReport[]> {
    const at = toDate(now);
    const rows = await this.prisma.tx(market).safetyReport.findMany({
      where: {
        ...this.scope(market),
        serviceAreaCode,
        OR: [{ avoidUntil: { gt: at } }, { flaggedUntil: { gt: at } }],
      },
      take: 2000,
    });
    return rows.map(reportOf);
  }

  async insertZone(market: MarketContext, zone: SafetyZone): Promise<void> {
    await this.prisma.tx(market).safetyZone.create({
      data: {
        ...this.scope(market),
        id: zone.id,
        serviceAreaCode: zone.serviceAreaCode,
        centerLat: zone.center?.lat ?? null,
        centerLng: zone.center?.lng ?? null,
        radiusMetres: zone.radiusMetres,
        reason: zone.reason,
        startsAt: toDate(zone.startsAt),
        until: toDate(zone.until),
        endedAt: maybeDate(zone.endedAt),
        createdBy: zone.createdBy,
        endedBy: zone.endedBy,
        version: zone.version,
      },
    });
  }

  async updateZone(market: MarketContext, zone: SafetyZone): Promise<boolean> {
    const updated = await this.prisma.tx(market).safetyZone.updateMany({
      where: { ...this.scope(market), id: zone.id, version: zone.version - 1 },
      data: { endedAt: maybeDate(zone.endedAt), endedBy: zone.endedBy, version: zone.version },
    });
    return updated.count === 1;
  }

  async findZone(market: MarketContext, id: string): Promise<SafetyZone | undefined> {
    const row = await this.prisma
      .tx(market)
      .safetyZone.findFirst({ where: { ...this.scope(market), id } });
    return row === null ? undefined : zoneOf(row);
  }

  async listZones(
    market: MarketContext,
    active: boolean,
    now: Temporal.Instant,
    limit: number,
  ): Promise<SafetyZone[]> {
    const at = toDate(now);
    const rows = await this.prisma.tx(market).safetyZone.findMany({
      where: {
        ...this.scope(market),
        ...(active
          ? { endedAt: null, startsAt: { lte: at }, until: { gt: at } }
          : { OR: [{ endedAt: { not: null } }, { until: { lte: at } }] }),
      },
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(zoneOf);
  }

  async findContact(
    market: MarketContext,
    courierId: string,
  ): Promise<EmergencyContactRecord | undefined> {
    const row = await this.prisma
      .tx(market)
      .safetyContact.findFirst({ where: { ...this.scope(market), courierId } });
    return row === null
      ? undefined
      : {
          courierId: row.courierId,
          name: row.name,
          phone: row.phone,
          relation: row.relation,
          updatedAt: toInstant(row.updatedAt),
        };
  }

  async saveContact(market: MarketContext, contact: EmergencyContactRecord): Promise<void> {
    const data = {
      name: contact.name,
      phone: contact.phone,
      relation: contact.relation,
      updatedAt: toDate(contact.updatedAt),
    };
    await this.prisma.tx(market).safetyContact.upsert({
      where: {
        marketId: market.marketId,
        marketId_courierId: { marketId: market.marketId, courierId: contact.courierId },
      },
      create: { ...this.scope(market), courierId: contact.courierId, ...data },
      update: data,
    });
  }

  async deleteContact(market: MarketContext, courierId: string): Promise<boolean> {
    const deleted = await this.prisma
      .tx(market)
      .safetyContact.deleteMany({ where: { ...this.scope(market), courierId } });
    return deleted.count > 0;
  }

  async findPosition(
    market: MarketContext,
    courierId: string,
  ): Promise<CourierPosition | undefined> {
    const row = await this.prisma
      .tx(market)
      .safetyPosition.findFirst({ where: { ...this.scope(market), courierId } });
    return row === null ? undefined : positionOf(row);
  }

  async savePosition(market: MarketContext, position: CourierPosition): Promise<void> {
    const data = {
      deliveryId: position.deliveryId,
      lat: position.point.lat,
      lng: position.point.lng,
      accuracy: position.accuracyMetres,
      recordedAt: toDate(position.recordedAt),
      anchorLat: position.anchor.lat,
      anchorLng: position.anchor.lng,
      stillSince: toDate(position.stillSince),
      stops: position.stops.map((stop) => [stop.lat, stop.lng]),
      longStopAt: maybeDate(position.longStopAt),
    };
    await this.prisma.tx(market).safetyPosition.upsert({
      where: {
        marketId: market.marketId,
        marketId_courierId: { marketId: market.marketId, courierId: position.courierId },
      },
      create: { ...this.scope(market), courierId: position.courierId, ...data },
      update: data,
    });
  }

  async positionsOnJob(
    market: MarketContext,
    since: Temporal.Instant,
    limit: number,
  ): Promise<CourierPosition[]> {
    const rows = await this.prisma.tx(market).safetyPosition.findMany({
      where: {
        ...this.scope(market),
        deliveryId: { not: null },
        longStopAt: null,
        recordedAt: { gte: toDate(since) },
      },
      orderBy: { stillSince: 'asc' },
      take: limit,
    });
    return rows.map(positionOf);
  }

  async clearClosedPoints(market: MarketContext, before: Temporal.Instant): Promise<number> {
    const cleared = await this.prisma.tx(market).safetyAlert.updateMany({
      where: {
        ...this.scope(market),
        status: { notIn: ['checking', 'open', 'acknowledged'] },
        raisedAt: { lt: toDate(before) },
        lastAt: { not: null },
      },
      data: { lastLat: null, lastLng: null, lastAccuracy: null, lastAt: null },
    });
    return cleared.count;
  }

  async purgePositions(market: MarketContext, before: Temporal.Instant): Promise<number> {
    const deleted = await this.prisma.tx(market).safetyPosition.deleteMany({
      where: { ...this.scope(market), recordedAt: { lt: toDate(before) } },
    });
    return deleted.count;
  }

  async summary(
    market: MarketContext,
    now: Temporal.Instant,
    dayStart: Temporal.Instant,
  ): Promise<SafetySummaryCounts> {
    const tx = this.prisma.tx(market);
    const scope = this.scope(market);
    const at = toDate(now);
    // One after another: the unit's connection runs one query at a time.
    const active = { in: ['open', 'acknowledged'] };
    const openAlerts = await tx.safetyAlert.count({
      where: { ...scope, shadow: false, status: active },
    });
    const openEmergencies = await tx.safetyAlert.count({
      where: { ...scope, shadow: false, kind: 'emergency', status: active },
    });
    const newReports = await tx.safetyReport.count({ where: { ...scope, status: 'new' } });
    const activeZones = await tx.safetyZone.count({
      where: { ...scope, endedAt: null, startsAt: { lte: at }, until: { gt: at } },
    });
    const shadowAlertsToday = await tx.safetyAlert.count({
      where: { ...scope, shadow: true, raisedAt: { gte: toDate(dayStart) } },
    });
    return { openAlerts, openEmergencies, newReports, activeZones, shadowAlertsToday };
  }
}
