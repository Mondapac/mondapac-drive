import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { DELIVERY_VIEW } from '../../contracts/permissions';
import { deliveredAt, isLate, promisedBy } from '../../domain/admin-operations';
import { delayExplanationInput } from '../../domain/delay-explanation';
import { needsColdChain } from '../../domain/parcel';
import {
  ACCESS_DENIED,
  isAdmin,
  readDelivery,
  type DeliveryAccessDependencies,
} from '../deliveries';
import type { DeliveryFailure } from '../failure';
import type { DeliveryRef } from './merchant-deliveries.use-case';

/**
 * One delivery's timeline as it may be sent to a model (category `delivery-timeline`, the same
 * allow-list as "why is this delivery late"): for the assistant module's copilot (package 103).
 * Rule `permissions [delivery.delivery.view]`, admins only.
 */
export class DeliveryTimelineForAi extends UseCase<
  DeliveryRef,
  { readonly input: string },
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.delivery-timeline-for-ai',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    ref: DeliveryRef,
  ): Promise<Result<{ readonly input: string }, DeliveryFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const read = await readDelivery(this.deps, context.market, ref.deliveryId, () => true);
    if (!read.ok) return read;
    const delivery = read.value;
    const now = this.deps.clock.now();
    const settings = this.deps.markets.get(context.market.marketId);
    const promise = promisedBy(delivery, settings);
    const temperature = delivery.parcel.temperature;
    return ok({
      input: delayExplanationInput(delivery, {
        promisedBy: promise,
        late: isLate(delivery.status, promise, deliveredAt(delivery), now),
        now,
        onDemandPromiseMinutes: settings.promise.onDemandMinutes,
        coldLimitCelsius: needsColdChain(temperature)
          ? settings.coldChain[temperature].maxCelsius
          : null,
      }),
    });
  }
}
