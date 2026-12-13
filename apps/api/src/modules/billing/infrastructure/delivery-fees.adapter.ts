import type { CallContext, Id } from '@mondapac-drive/shared-kernel';
import type { DeliveryBillingView, DeliveryForBilling } from '../../delivery';
import type { DeliveryFees } from '../application/ports';

/**
 * {@link DeliveryFees} over delivery's public system read: the booked fee, tax, references and
 * checkout fee of a delivery. The call context is the subscriber's system context; delivery's
 * gate refuses any other actor.
 */
export class DeliveryModuleFees implements DeliveryFees {
  constructor(private readonly view: DeliveryBillingView) {}

  feeOf(context: CallContext, deliveryId: string): Promise<DeliveryForBilling | undefined> {
    return this.view.feeOf(context, deliveryId as Id<'Delivery'>);
  }
}
