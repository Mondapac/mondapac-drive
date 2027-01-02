import type { CallContext } from '@mondapac-drive/shared-kernel';
import { parseId } from '@mondapac-drive/shared-kernel';
import type { DeliverySafetyView } from '../../delivery';
import type { CourierDeliveries, CourierDelivery } from '../application/ports';

/** {@link CourierDeliveries} over delivery's `DeliverySafetyView` (the courier's own only). */
export class DeliveryCourierDeliveries implements CourierDeliveries {
  constructor(private readonly view: DeliverySafetyView) {}

  async ownDelivery(
    context: CallContext,
    deliveryId: string,
  ): Promise<CourierDelivery | undefined> {
    const id = parseId<'Delivery'>(deliveryId);
    if (!id.ok) return undefined;
    return this.view.forSafety(context, id.value);
  }
}
