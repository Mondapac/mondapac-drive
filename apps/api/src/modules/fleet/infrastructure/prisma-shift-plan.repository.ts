import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type { ShiftPlanRepository, ShiftPlanWeekState } from '../application/ports';
import type { PlannedShiftState, PublishedShift } from '../domain/shift-plan';

const toDay = (date: string): Date => new Date(`${date}T00:00:00.000Z`);
const fromDay = (date: Date): string => date.toISOString().slice(0, 10);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const SELECT_SHIFT = {
  id: true,
  courierId: true,
  date: true,
  startMinute: true,
  minutes: true,
  serviceAreaCode: true,
  vehicleId: true,
  version: true,
} as const;

interface ShiftRow {
  readonly id: string;
  readonly courierId: string;
  readonly date: Date;
  readonly startMinute: number;
  readonly minutes: number;
  readonly serviceAreaCode: string;
  readonly vehicleId: string | null;
  readonly version: number;
}

const readShift = (row: ShiftRow): PlannedShiftState => ({
  id: row.id as Id<'PlannedShift'>,
  courierId: row.courierId as Id<'Courier'>,
  date: fromDay(row.date),
  startMinute: row.startMinute,
  minutes: row.minutes,
  serviceAreaCode: row.serviceAreaCode,
  vehicleId: row.vehicleId as Id<'Vehicle'> | null,
  version: row.version,
});

/** The snapshot of a published week as read back: only well-formed entries are kept. */
function readSnapshot(value: unknown): PublishedShift[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    const shift = entry as Partial<PublishedShift> | null;
    return shift !== null &&
      typeof shift === 'object' &&
      typeof shift.id === 'string' &&
      typeof shift.courierId === 'string' &&
      typeof shift.date === 'string' &&
      typeof shift.start === 'string' &&
      typeof shift.minutes === 'number' &&
      typeof shift.serviceAreaCode === 'string'
      ? [
          {
            id: shift.id,
            courierId: shift.courierId,
            date: shift.date,
            start: shift.start,
            minutes: shift.minutes,
            serviceAreaCode: shift.serviceAreaCode,
            vehicleId: typeof shift.vehicleId === 'string' ? shift.vehicleId : null,
          },
        ]
      : [];
  });
}

/**
 * {@link ShiftPlanRepository} on `fleet.planned_shifts` and `fleet.shift_plan_weeks`, through the
 * open unit's guarded client. A shift's version is its lock; a courier-day holds one shift (the
 * unique key), so a concurrent create of the same day is stale for the loser.
 */
export class PrismaShiftPlanRepository implements ShiftPlanRepository {
  constructor(private readonly prisma: PrismaService) {}

  private scope(market: MarketContext) {
    return { marketId: market.marketId, tenantId: market.tenantId };
  }

  async shiftsOfWeek(market: MarketContext, week: string, serviceArea?: string) {
    const first = toDay(week);
    const last = new Date(first.getTime() + 6 * 86_400_000);
    const rows = await this.prisma.tx(market).fleetPlannedShift.findMany({
      where: {
        ...this.scope(market),
        date: { gte: first, lte: last },
        ...(serviceArea === undefined ? {} : { serviceAreaCode: serviceArea }),
      },
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
      select: SELECT_SHIFT,
    });
    return rows.map(readShift);
  }

  async findShift(market: MarketContext, id: Id<'PlannedShift'>) {
    const row = await this.prisma.tx(market).fleetPlannedShift.findFirst({
      where: { ...this.scope(market), id },
      select: SELECT_SHIFT,
    });
    return row === null ? undefined : readShift(row);
  }

  async findShiftOf(market: MarketContext, courierId: Id<'Courier'>, date: string) {
    const row = await this.prisma.tx(market).fleetPlannedShift.findFirst({
      where: { ...this.scope(market), courierId, date: toDay(date) },
      select: SELECT_SHIFT,
    });
    return row === null ? undefined : readShift(row);
  }

  async saveShift(
    market: MarketContext,
    shift: PlannedShiftState,
    previousVersion: number | undefined,
  ) {
    const tx = this.prisma.tx(market);
    const columns = {
      startMinute: shift.startMinute,
      minutes: shift.minutes,
      serviceAreaCode: shift.serviceAreaCode,
      vehicleId: shift.vehicleId,
      version: shift.version,
    };
    if (previousVersion === undefined) {
      const created = await tx.fleetPlannedShift.createMany({
        data: [
          {
            ...this.scope(market),
            id: shift.id,
            courierId: shift.courierId,
            date: toDay(shift.date),
            ...columns,
          },
        ],
        skipDuplicates: true,
      });
      if (created.count !== 1) throw new StaleAggregateError('planned-shift', shift.id);
      return;
    }
    const updated = await tx.fleetPlannedShift.updateMany({
      where: { ...this.scope(market), id: shift.id, version: previousVersion },
      data: columns,
    });
    if (updated.count !== 1) throw new StaleAggregateError('planned-shift', shift.id);
  }

  async deleteShift(market: MarketContext, id: Id<'PlannedShift'>) {
    const deleted = await this.prisma.tx(market).fleetPlannedShift.deleteMany({
      where: { ...this.scope(market), id },
    });
    return deleted.count === 1;
  }

  async insertMissing(market: MarketContext, shifts: readonly PlannedShiftState[]) {
    if (shifts.length === 0) return 0;
    const created = await this.prisma.tx(market).fleetPlannedShift.createMany({
      data: shifts.map((shift) => ({
        ...this.scope(market),
        id: shift.id,
        courierId: shift.courierId,
        date: toDay(shift.date),
        startMinute: shift.startMinute,
        minutes: shift.minutes,
        serviceAreaCode: shift.serviceAreaCode,
        vehicleId: shift.vehicleId,
        version: shift.version,
      })),
      skipDuplicates: true,
    });
    return created.count;
  }

  async weeks(market: MarketContext, weeks: readonly string[]): Promise<ShiftPlanWeekState[]> {
    if (weeks.length === 0) return [];
    const rows = await this.prisma.tx(market).fleetShiftPlanWeek.findMany({
      where: { ...this.scope(market), week: { in: weeks.map(toDay) } },
      select: { week: true, publishedAt: true, changedAt: true, dirty: true, snapshot: true },
    });
    return rows.map((row) => ({
      week: fromDay(row.week),
      ...(row.publishedAt === null ? {} : { publishedAt: toInstant(row.publishedAt) }),
      changedAt: toInstant(row.changedAt),
      dirty: row.dirty,
      ...(row.publishedAt === null ? {} : { snapshot: readSnapshot(row.snapshot) }),
    }));
  }

  async markChanged(market: MarketContext, week: string, now: Temporal.Instant) {
    const tx = this.prisma.tx(market);
    const scope = this.scope(market);
    const changedAt = new Date(now.epochMilliseconds);
    const updated = await tx.fleetShiftPlanWeek.updateMany({
      where: { ...scope, week: toDay(week) },
      data: { changedAt, dirty: true },
    });
    if (updated.count === 1) return;
    const created = await tx.fleetShiftPlanWeek.createMany({
      data: [{ ...scope, week: toDay(week), changedAt, dirty: true }],
      skipDuplicates: true,
    });
    // A concurrent first change made the row: this one changes it again.
    if (created.count === 0) {
      await tx.fleetShiftPlanWeek.updateMany({
        where: { ...scope, week: toDay(week) },
        data: { changedAt, dirty: true },
      });
    }
  }

  async publish(
    market: MarketContext,
    week: string,
    snapshot: readonly PublishedShift[],
    now: Temporal.Instant,
  ) {
    const tx = this.prisma.tx(market);
    const scope = this.scope(market);
    const at = new Date(now.epochMilliseconds);
    const json = snapshot.map((shift) => ({ ...shift })) as Prisma.InputJsonValue;
    const data = { publishedAt: at, changedAt: at, dirty: false, snapshot: json };
    const updated = await tx.fleetShiftPlanWeek.updateMany({
      where: { ...scope, week: toDay(week) },
      data,
    });
    if (updated.count === 1) return;
    const created = await tx.fleetShiftPlanWeek.createMany({
      data: [{ ...scope, week: toDay(week), ...data }],
      skipDuplicates: true,
    });
    if (created.count === 0) {
      await tx.fleetShiftPlanWeek.updateMany({ where: { ...scope, week: toDay(week) }, data });
    }
  }
}
