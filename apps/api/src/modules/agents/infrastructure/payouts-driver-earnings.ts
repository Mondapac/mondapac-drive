import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { DriverEarnings as PayoutsDriverEarnings } from '../../payouts';
import type { DriverEarnings } from '../application/ports';

/** {@link DriverEarnings} over payouts' public facade. */
export class PayoutsDriverEarningsAdapter implements DriverEarnings {
  constructor(private readonly payouts: PayoutsDriverEarnings) {}

  earningOf(context: CallContext, deliveryId: string) {
    return this.payouts.payOf(context, deliveryId);
  }

  hasDeliveries(context: CallContext, courierId: string): Promise<boolean> {
    return this.payouts.hasDeliveries(context, courierId);
  }
}
