import { ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { courierOf, isAdmin, merchantOf, type DeliveryAccessDependencies } from '../deliveries';
import type { DeliveryFailure } from '../failure';
import type { DeliveryRef } from './merchant-deliveries.use-case';
import { reportFacts } from './system-reads.use-case';

/** What an incident copies from its delivery (handoff 92): ids, number and seller only. */
export interface DeliveryForIncident {
  readonly number: number | null;
  readonly merchantId: string;
  readonly sellerName: string;
  /** The courier assigned now, or the last one assigned. */
  readonly courierId: string | null;
}

/**
 * The incidents module's read of a delivery an actor reports on (handoff 92). Rule
 * `own-resources`: an admin reads any delivery of the Market (the incidents use case that calls
 * it holds its own permission), a merchant only its own, a courier only one it is or was
 * assigned; anything else answers undefined, as a missing delivery. No personal data.
 */
export class DeliveryIncidentFacts extends UseCase<
  DeliveryRef,
  DeliveryForIncident | undefined,
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.view-for-incident',
    rule: { kind: 'own-resources' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryAccessDependencies,
  ) {
    super(gate);
  }

  /** The delivery's facts, or undefined when it is missing or not the caller's. */
  async forIncident(
    context: CallContext,
    deliveryId: Id<'Delivery'>,
  ): Promise<DeliveryForIncident | undefined> {
    const result = await this.execute(context, { deliveryId });
    return result.ok ? result.value : undefined;
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<DeliveryForIncident | undefined, DeliveryFailure>> {
    const found = await this.deps.unitOfWork.run(
      context.market,
      async () => ok(await this.deps.deliveries.findById(context.market, input.deliveryId)),
      { readOnly: true },
    );
    if (!found.ok || found.value === undefined) return ok(undefined);
    const facts = reportFacts(found.value);
    const merchant = merchantOf(context);
    const courier = courierOf(context);
    const allowed =
      isAdmin(context) ||
      (merchant !== null && facts.merchantId === merchant) ||
      (courier !== null && facts.courierId === courier);
    if (!allowed) return ok(undefined);
    return ok({
      number: facts.number,
      merchantId: facts.merchantId,
      sellerName: facts.sellerName,
      courierId: facts.courierId,
    });
  }
}
