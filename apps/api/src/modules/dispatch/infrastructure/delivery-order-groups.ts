import type { CallContext, Id } from '@mondapac-drive/shared-kernel';
import type { DeliveryOrderGroupView } from '../../delivery';
import type {
  OrderGroupFacts,
  OrderGroups,
} from '../application/use-cases/keep-order-together.use-case';

/**
 * Dispatch's {@link OrderGroups} over delivery's `DeliveryOrderGroupView` (package 102), a
 * `system` read: only the subscriber calls it, with the dispatcher's system context. A refused
 * read keeps nothing together.
 */
export class DeliveryOrderGroups implements OrderGroups {
  constructor(private readonly view: DeliveryOrderGroupView) {}

  async groupOf(context: CallContext, deliveryId: Id<'Delivery'>): Promise<OrderGroupFacts> {
    const result = await this.view.execute(context, { deliveryId });
    if (!result.ok) return { mode: 'off', parts: [] };
    return {
      mode: result.value.mode,
      parts: result.value.parts.map((part) => ({ deliveryId: part.deliveryId })),
    };
  }
}
