import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { FindArrivingDeliveries } from '../../tracking';
import type { ArrivingDeliveries } from '../application/ports';

/**
 * The arriving deliveries through tracking's `FindArrivingDeliveries` (rule `system`), with the
 * Market's system context the sweep runs with. A refusal answers no delivery: the next sweep
 * asks again.
 */
export class TrackingArrivingDeliveries implements ArrivingDeliveries {
  constructor(private readonly find: FindArrivingDeliveries) {}

  async within(context: CallContext, radiusMetres: number): Promise<readonly string[]> {
    const found = await this.find.execute(context, { radiusMetres });
    return found.ok ? found.value.deliveryIds : [];
  }
}
