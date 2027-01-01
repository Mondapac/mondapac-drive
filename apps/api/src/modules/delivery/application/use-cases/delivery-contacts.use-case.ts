import { ok, type Id, type MarketContext, type Temporal } from '@mondapac-drive/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { DeliveryState } from '../../domain/delivery';
import type { DeliveryRepository } from '../ports';

/**
 * Who carries a delivery, when it ended and the recipient's number, for masked calling and chat
 * (handoff 90). No UseCaseGate, as tracking's CourierPositions: communications asks for it while
 * serving a courier, an anonymous tracking link or a signed provider webhook, after its own use
 * case has authorised the caller. Only communications may import it (dependency rule
 * `delivery-contacts-are-for-communications`). The number is used in memory to dial or text and
 * is never stored, returned to a client or logged.
 */
export interface DeliveryContact {
  /** The courier who carries it now (or finished it); null while nobody does. */
  readonly courierId: string | null;
  /** When it was delivered, failed or cancelled; null while it runs. */
  readonly endedAt: Temporal.Instant | null;
  readonly dropoffPhone: string;
}

function endedAtOf(delivery: DeliveryState): Temporal.Instant | null {
  const last = (type: string) =>
    delivery.history.filter((entry) => entry.type === type).at(-1)?.at ?? null;
  switch (delivery.status) {
    case 'DELIVERED':
      return last('delivered');
    case 'CANCELLED':
      return last('cancelled');
    case 'DELIVERY_FAILED':
    case 'RETURNING':
    case 'RETURNED':
      return last('delivery_failed');
    default:
      return null;
  }
}

export class DeliveryContacts {
  constructor(
    private readonly deps: {
      readonly deliveries: DeliveryRepository;
      readonly unitOfWork: UnitOfWork;
    },
  ) {}

  /** Undefined when the Market has no such delivery. Call outside any open unit. */
  async of(market: MarketContext, deliveryId: string): Promise<DeliveryContact | undefined> {
    const found = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.deliveries.findById(market, deliveryId as Id<'Delivery'>)),
      { readOnly: true },
    );
    const delivery = found.ok ? found.value : undefined;
    if (delivery === undefined) return undefined;
    return {
      courierId: delivery.courierId ?? null,
      endedAt: endedAtOf(delivery),
      dropoffPhone: delivery.dropoff.contactPhone,
    };
  }
}
