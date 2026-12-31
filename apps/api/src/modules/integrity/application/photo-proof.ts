import { ok, type CallContext, type Clock } from '@mondapac-drive/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { PhotoProofPolicy } from '../../delivery';
import { courierOf } from './callers';
import type { IntegrityRepository } from './ports';

/**
 * Delivery's photo-proof policy (handoff 99): whether a reviewer's `require-photo` decision runs
 * for the courier of this call. Read straight from the store, not through a courier permission,
 * so a role without `integrity.device.report` cannot lift the decision (Hassan M1). Only a
 * courier's own context is answered; a failed read throws, and delivery then asks for a photo.
 */
export class CourierPhotoProof implements PhotoProofPolicy {
  constructor(
    private readonly store: IntegrityRepository,
    private readonly unitOfWork: UnitOfWork,
    private readonly clock: Clock,
  ) {}

  async required(context: CallContext): Promise<boolean> {
    const courierId = courierOf(context);
    if (courierId === null) return false;
    const { market } = context;
    const answer = await this.unitOfWork.run<boolean, never>(
      market,
      async () => ok(await this.store.photoProofRequired(market, courierId, this.clock.now())),
      { readOnly: true },
    );
    return answer.ok && answer.value;
  }
}
