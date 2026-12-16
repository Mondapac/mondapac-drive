import { geoPoint, Temporal, type Id, type MarketContext } from '@mondapac-drive/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { BoardJob, DispatchBoardReads } from '../application/ports';
import type { Temperature, VehicleType } from '../domain/courier';
import type { JobStatus } from '../domain/dispatch-job';
import type { Suggestion } from '../domain/smart-dispatch';

const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** A stored suggestion as the board shows it; a malformed one is left out. */
function suggestionOf(kind: string | null, value: unknown): Suggestion | null {
  if ((kind !== 'assisted' && kind !== 'shadow') || value === null || typeof value !== 'object') {
    return null;
  }
  const stored = value as Record<string, unknown>;
  if (typeof stored.at !== 'string' || typeof stored.courierId !== 'string') return null;
  try {
    return {
      ...(stored as unknown as Omit<Suggestion, 'kind' | 'at'>),
      kind,
      at: Temporal.Instant.from(stored.at),
    };
  } catch {
    return null;
  }
}

/**
 * {@link DispatchBoardReads} on `dispatch.jobs` and `dispatch.offers`: two statements (the jobs,
 * then the pending offers of all of them), never one per job.
 */
export class PrismaDispatchBoardReads implements DispatchBoardReads {
  constructor(private readonly prisma: PrismaService) {}

  async openJobs(
    market: MarketContext,
    statuses: readonly JobStatus[],
    limit: number,
  ): Promise<readonly BoardJob[]> {
    const client = this.prisma.tx(market);
    const scope = { marketId: market.marketId, tenantId: market.tenantId };
    const rows = await client.dispatchJob.findMany({
      where: { ...scope, status: { in: [...statuses] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: {
        id: true,
        deliveryId: true,
        status: true,
        round: true,
        opensAt: true,
        temperature: true,
        pickupLat: true,
        pickupLng: true,
        assignedCourierId: true,
        assignedVehicle: true,
        assignmentMethod: true,
        assignedAt: true,
        serviceAreaCode: true,
        manualOnly: true,
        nextActionAt: true,
        suggestionKind: true,
        suggestion: true,
      },
    });
    if (rows.length === 0) return [];
    const offers = await client.dispatchOffer.findMany({
      where: { ...scope, status: 'PENDING', jobId: { in: rows.map((row) => row.id) } },
      orderBy: [{ expiresAt: 'asc' }, { sequence: 'asc' }],
      select: { jobId: true, courierId: true, expiresAt: true },
    });
    const pending = new Map<string, { courierId: Id<'Courier'>; expiresAt: Temporal.Instant }[]>();
    for (const offer of offers) {
      const list = pending.get(offer.jobId) ?? [];
      list.push({
        courierId: offer.courierId as Id<'Courier'>,
        expiresAt: toInstant(offer.expiresAt),
      });
      pending.set(offer.jobId, list);
    }
    return rows.map((row) => ({
      deliveryId: row.deliveryId as Id<'Delivery'>,
      status: row.status as JobStatus,
      round: row.round,
      opensAt: toInstant(row.opensAt),
      temperature: row.temperature as Temperature,
      pickup: geoPoint(row.pickupLat, row.pickupLng),
      pendingOffers: pending.get(row.id) ?? [],
      assignment:
        row.assignedCourierId !== null &&
        row.assignedVehicle !== null &&
        row.assignmentMethod !== null &&
        row.assignedAt !== null
          ? {
              courierId: row.assignedCourierId as Id<'Courier'>,
              vehicle: row.assignedVehicle as VehicleType,
              method: row.assignmentMethod as 'offer' | 'manual' | 'direct',
              at: toInstant(row.assignedAt),
            }
          : null,
      serviceAreaCode: row.serviceAreaCode,
      manualOnly: row.manualOnly,
      parked:
        row.status === 'OFFERING' && row.nextActionAt === null && !pending.has(row.id),
      suggestion: suggestionOf(row.suggestionKind, row.suggestion),
    }));
  }
}
