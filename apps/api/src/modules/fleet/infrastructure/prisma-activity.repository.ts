import { Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type { ActivityRepository } from '../application/ports';
import type { DeliveryActivity, OfferOutcome } from '../domain/delivery-activity';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const optionalDate = (instant: Temporal.Instant | undefined): Date | null =>
  instant === undefined ? null : toDate(instant);

const SELECT_ACTIVITY = {
  deliveryId: true,
  courierAccountId: true,
  assignedAt: true,
  pickedUpAt: true,
  deliveredAt: true,
  failedAt: true,
  promisedEnd: true,
  pickupSeconds: true,
  dropSeconds: true,
  onTime: true,
  statusVersion: true,
  revision: true,
  createdAt: true,
} as const;

const columnsOf = (activity: DeliveryActivity) => ({
  courierAccountId: activity.courierAccountId ?? null,
  assignedAt: optionalDate(activity.assignedAt),
  pickedUpAt: optionalDate(activity.pickedUpAt),
  deliveredAt: optionalDate(activity.deliveredAt),
  failedAt: optionalDate(activity.failedAt),
  promisedEnd: optionalDate(activity.promisedEnd),
  pickupSeconds: activity.pickupSeconds ?? null,
  dropSeconds: activity.dropSeconds ?? null,
  onTime: activity.onTime ?? null,
  statusVersion: activity.statusVersion,
  revision: activity.revision,
});

/**
 * {@link ActivityRepository} on the performance read model's tables, through the open unit's
 * guarded client. A delivery's row is locked by its revision; an offer's row has columns each
 * event fills on its own (sent, outcome), so those writes need no lock and cannot lose each
 * other; a booking is counted by an in-place increment.
 */
export class PrismaActivityRepository implements ActivityRepository {
  constructor(private readonly prisma: PrismaService) {}

  private scope(market: MarketContext) {
    return { marketId: market.marketId, tenantId: market.tenantId };
  }

  async findDelivery(market: MarketContext, deliveryId: Id<'Delivery'>) {
    const row = await this.prisma.tx(market).fleetDeliveryActivity.findFirst({
      where: { ...this.scope(market), deliveryId },
      select: SELECT_ACTIVITY,
    });
    if (row === null) return undefined;
    const set = <K extends string>(key: K, date: Date | null) =>
      date === null ? {} : ({ [key]: toInstant(date) } as Record<K, Temporal.Instant>);
    return {
      deliveryId: row.deliveryId as Id<'Delivery'>,
      ...(row.courierAccountId === null ? {} : { courierAccountId: row.courierAccountId }),
      ...set('assignedAt', row.assignedAt),
      ...set('pickedUpAt', row.pickedUpAt),
      ...set('deliveredAt', row.deliveredAt),
      ...set('failedAt', row.failedAt),
      ...set('promisedEnd', row.promisedEnd),
      ...(row.pickupSeconds === null ? {} : { pickupSeconds: row.pickupSeconds }),
      ...(row.dropSeconds === null ? {} : { dropSeconds: row.dropSeconds }),
      ...(row.onTime === null ? {} : { onTime: row.onTime }),
      statusVersion: row.statusVersion,
      revision: row.revision,
      createdAt: toInstant(row.createdAt),
    } satisfies DeliveryActivity;
  }

  async saveDelivery(
    market: MarketContext,
    activity: DeliveryActivity,
    previousRevision: number | undefined,
  ) {
    const tx = this.prisma.tx(market);
    if (previousRevision === undefined) {
      const created = await tx.fleetDeliveryActivity.createMany({
        data: [
          {
            ...this.scope(market),
            deliveryId: activity.deliveryId,
            createdAt: toDate(activity.createdAt),
            ...columnsOf(activity),
          },
        ],
        skipDuplicates: true,
      });
      if (created.count !== 1)
        throw new StaleAggregateError('delivery-activity', activity.deliveryId);
      return;
    }
    const updated = await tx.fleetDeliveryActivity.updateMany({
      where: { ...this.scope(market), deliveryId: activity.deliveryId, revision: previousRevision },
      data: columnsOf(activity),
    });
    if (updated.count !== 1)
      throw new StaleAggregateError('delivery-activity', activity.deliveryId);
  }

  async recordOfferSent(
    market: MarketContext,
    offerId: string,
    courierAccountId: string,
    at: Temporal.Instant,
  ) {
    const tx = this.prisma.tx(market);
    const created = await tx.fleetOfferActivity.createMany({
      data: [
        {
          ...this.scope(market),
          offerId,
          courierAccountId,
          sentAt: toDate(at),
          createdAt: toDate(at),
        },
      ],
      skipDuplicates: true,
    });
    if (created.count === 1) return;
    await tx.fleetOfferActivity.updateMany({
      where: { ...this.scope(market), offerId, sentAt: null },
      data: { sentAt: toDate(at) },
    });
  }

  async recordOfferOutcome(
    market: MarketContext,
    offerId: string,
    courierAccountId: string,
    outcome: OfferOutcome,
    at: Temporal.Instant,
  ) {
    const tx = this.prisma.tx(market);
    const created = await tx.fleetOfferActivity.createMany({
      data: [
        {
          ...this.scope(market),
          offerId,
          courierAccountId,
          outcome,
          outcomeAt: toDate(at),
          createdAt: toDate(at),
        },
      ],
      skipDuplicates: true,
    });
    if (created.count === 1) return;
    await tx.fleetOfferActivity.updateMany({
      where: { ...this.scope(market), offerId, outcome: null },
      data: { outcome, outcomeAt: toDate(at) },
    });
  }

  async addBooking(market: MarketContext, hourStart: Temporal.Instant) {
    const tx = this.prisma.tx(market);
    const where = { ...this.scope(market), hourStart: toDate(hourStart) };
    const bumped = await tx.fleetDemandHour.updateMany({
      where,
      data: { bookings: { increment: 1 } },
    });
    if (bumped.count === 1) return;
    const created = await tx.fleetDemandHour.createMany({
      data: [{ ...where, bookings: 1 }],
      skipDuplicates: true,
    });
    // Another booking created the hour first: count this one on it.
    if (created.count === 0) {
      await tx.fleetDemandHour.updateMany({ where, data: { bookings: { increment: 1 } } });
    }
  }

  async purge(
    market: MarketContext,
    before: {
      readonly activity: Temporal.Instant;
      readonly demand: Temporal.Instant;
      readonly messages: Temporal.Instant;
    },
  ) {
    const tx = this.prisma.tx(market);
    const scope = this.scope(market);
    const deliveries = await tx.fleetDeliveryActivity.deleteMany({
      where: { ...scope, createdAt: { lt: toDate(before.activity) } },
    });
    const offers = await tx.fleetOfferActivity.deleteMany({
      where: { ...scope, createdAt: { lt: toDate(before.activity) } },
    });
    const demand = await tx.fleetDemandHour.deleteMany({
      where: { ...scope, hourStart: { lt: toDate(before.demand) } },
    });
    const messages = await tx.fleetCourierMessage.deleteMany({
      where: { ...scope, sentAt: { lt: toDate(before.messages) } },
    });
    return {
      activity: deliveries.count + offers.count,
      demand: demand.count,
      messages: messages.count,
    };
  }
}
