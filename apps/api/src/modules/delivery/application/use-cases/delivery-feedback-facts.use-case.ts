import { ok, type Id, type MarketContext, type Temporal } from '@mondapac-drive/shared-kernel';
import type { ObjectStore } from '../../../../platform/storage/object-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { DeliveryState } from '../../domain/delivery';
import type { DeliveryStatus } from '../../domain/delivery-status';
import type { DeliveryRepository, ProofPhotoMediaType, ProofPhotoRepository } from '../ports';

/**
 * What feedback (handoff 95) needs of a delivery: its status and times, merchant, seller and
 * courier, the fee's currency and the recipient's language. No name, address or phone of the
 * recipient. No UseCaseGate, as communications' DeliveryContacts: feedback asks for it while
 * serving an anonymous tracking link (after resolving its token), a courier or an admin, after its
 * own use case has authorised the caller. Only feedback's infrastructure may import it (dependency
 * rule `delivery-feedback-facts-are-for-feedback`).
 */
export interface DeliveryFeedbackFact {
  readonly status: DeliveryStatus;
  readonly merchantId: string;
  /** The courier who carries it now (or finished it); null while nobody does. */
  /** The courier now, or the last one once the delivery ended (ratings and tips). */
  readonly courierId: string | null;
  /** The courier assigned now; null after an unassignment. */
  readonly currentCourierId: string | null;
  /** The pickup contact as booked: the seller the scorecard keys. */
  readonly sellerName: string;
  readonly pickedUpAt: Temporal.Instant | null;
  readonly deliveredAt: Temporal.Instant | null;
  /** When it was delivered, failed or cancelled; null while it runs. */
  readonly endedAt: Temporal.Instant | null;
  readonly currency: string;
  readonly recipientLanguage: string | null;
}

/** The newest proof photo of a delivered delivery. */
export interface DeliveryProofPhotoBytes {
  readonly mediaType: ProofPhotoMediaType;
  readonly bytes: Uint8Array;
}

function lastAt(delivery: DeliveryState, type: string): Temporal.Instant | null {
  return delivery.history.filter((entry) => entry.type === type).at(-1)?.at ?? null;
}

function endedAtOf(delivery: DeliveryState): Temporal.Instant | null {
  switch (delivery.status) {
    case 'DELIVERED':
      return lastAt(delivery, 'delivered');
    case 'CANCELLED':
      return lastAt(delivery, 'cancelled');
    case 'DELIVERY_FAILED':
    case 'RETURNING':
    case 'RETURNED':
      return lastAt(delivery, 'delivery_failed');
    default:
      return null;
  }
}

export class DeliveryFeedbackFacts {
  constructor(
    private readonly deps: {
      readonly deliveries: DeliveryRepository;
      readonly photos: ProofPhotoRepository;
      readonly files: ObjectStore;
      readonly unitOfWork: UnitOfWork;
    },
  ) {}

  /** Undefined when the Market has no such delivery. Call outside any open unit. */
  async of(market: MarketContext, deliveryId: string): Promise<DeliveryFeedbackFact | undefined> {
    const { deliveries, unitOfWork } = this.deps;
    const found = await unitOfWork.run(
      market,
      async () => {
        const delivery = await deliveries.findById(market, deliveryId as Id<'Delivery'>);
        if (delivery === undefined) return ok(undefined);
        return ok({
          delivery,
          language: await deliveries.recipientLanguageOf(market, delivery.id),
        });
      },
      { readOnly: true },
    );
    if (!found.ok || found.value === undefined) return undefined;
    const { delivery, language } = found.value;
    return {
      status: delivery.status,
      merchantId: delivery.merchantId,
      courierId: delivery.courierId ?? lastCourierOf(delivery),
      currentCourierId: delivery.courierId ?? null,
      sellerName: delivery.pickup.contactName,
      pickedUpAt: lastAt(delivery, 'picked_up'),
      deliveredAt: delivery.status === 'DELIVERED' ? lastAt(delivery, 'delivered') : null,
      endedAt: endedAtOf(delivery),
      currency: delivery.quote.total.currency,
      recipientLanguage: language ?? null,
    };
  }

  /**
   * The newest proof photo of a delivered delivery; undefined when it is not delivered, has none
   * or the photo is no longer stored. Throws the object store's unavailable error when storage is
   * down. Call outside any open unit.
   */
  async proofPhoto(
    market: MarketContext,
    deliveryId: string,
  ): Promise<DeliveryProofPhotoBytes | undefined> {
    const { deliveries, photos, files, unitOfWork } = this.deps;
    const found = await unitOfWork.run(
      market,
      async () => {
        const delivery = await deliveries.findById(market, deliveryId as Id<'Delivery'>);
        if (delivery === undefined || delivery.status !== 'DELIVERED') return ok(undefined);
        return ok((await photos.listFor(market, delivery.id)).at(-1));
      },
      { readOnly: true },
    );
    if (!found.ok || found.value === undefined) return undefined;
    const bytes = await files.get(found.value.storageKey);
    return bytes === null ? undefined : { mediaType: found.value.mediaType, bytes };
  }
}

function lastCourierOf(delivery: DeliveryState): string | null {
  return (
    delivery.history.filter((entry) => entry.type === 'courier_assigned').at(-1)?.courierId ?? null
  );
}
