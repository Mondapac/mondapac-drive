import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { DELIVERY_VIEW } from '../../contracts/permissions';
import { deliveredAt, isLate, promisedBy } from '../../domain/admin-operations';
import {
  acceptedSuggestion,
  DELAY_EXPLANATION_MAX_CHARS,
  delayExplanationInput,
} from '../../domain/delay-explanation';
import { needsColdChain } from '../../domain/parcel';
import {
  ACCESS_DENIED,
  isAdmin,
  readDelivery,
  type DeliveryAccessDependencies,
} from '../deliveries';
import type { DeliveryFailure } from '../failure';
import type { DelayExplainer } from '../ports';
import type { DeliveryRef } from './merchant-deliveries.use-case';

/** An explanation an AI model wrote: always shown labelled as a suggestion. */
export interface DelayExplanation {
  readonly text: string;
  readonly model: string;
  readonly generatedAt: string;
}

export const AI_NOT_AVAILABLE: DeliveryFailure = {
  code: 'ai.not-available',
  message: 'The AI explanation is not available now; the delivery page works as before',
};
export const AI_FAILED: DeliveryFailure = {
  code: 'ai.failed',
  message: 'The AI explanation could not be written now; try again later',
};

export interface DelayExplanationDependencies extends DeliveryAccessDependencies {
  readonly explainer: DelayExplainer;
}

const anyDelivery = (): boolean => true;

/**
 * Whether "why is this delivery late" may be offered now (handoff 84): the capability is on, the
 * Market's model route is usable and its caps have room. Rule `permissions
 * [delivery.delivery.view]`, admins only. Off answers false: the panel hides the button.
 */
export class DelayExplanationAvailability extends UseCase<
  Record<string, never>,
  { readonly available: boolean },
  DeliveryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.delay-explanation-availability',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly explainer: DelayExplainer,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly available: boolean }, DeliveryFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    return ok({ available: await this.explainer.available(context) });
  }
}

/**
 * "Why is this delivery late" (handoff 84, capability `delivery.delay-explanation`): the
 * delivery is read in its own read-only unit, its allow-listed timeline (statuses and minutes,
 * suburbs, vehicle, targets, reason codes; no person, address, point or note) goes to the model
 * outside any unit, and the answer is checked (plain text, no link, at most
 * {@link DELAY_EXPLANATION_MAX_CHARS} characters). On a click only; a suggestion, never stored,
 * and it changes nothing: no assignment, message or status. Rule `permissions
 * [delivery.delivery.view]`, admins only.
 */
export class ExplainDelay extends UseCase<DeliveryRef, DelayExplanation, DeliveryFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'delivery.explain-delay',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DelayExplanationDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeliveryRef,
  ): Promise<Result<DelayExplanation, DeliveryFailure>> {
    if (!isAdmin(context)) return err(ACCESS_DENIED);
    const read = await readDelivery(this.deps, context.market, input.deliveryId, anyDelivery);
    if (!read.ok) return read;
    if (!(await this.deps.explainer.available(context))) return err(AI_NOT_AVAILABLE);
    const delivery = read.value;
    const now = this.deps.clock.now();
    const settings = this.deps.markets.get(context.market.marketId);
    const promise = promisedBy(delivery, settings);
    const temperature = delivery.parcel.temperature;
    const input_ = delayExplanationInput(delivery, {
      promisedBy: promise,
      late: isLate(delivery.status, promise, deliveredAt(delivery), now),
      now,
      onDemandPromiseMinutes: settings.promise.onDemandMinutes,
      coldLimitCelsius: needsColdChain(temperature)
        ? settings.coldChain[temperature].maxCelsius
        : null,
    });
    const answer = await this.deps.explainer.explain(context, input_);
    if (!answer.ok) return err(answer.reason === 'not-available' ? AI_NOT_AVAILABLE : AI_FAILED);
    const text = acceptedSuggestion(answer.text, DELAY_EXPLANATION_MAX_CHARS);
    if (text === null) return err(AI_FAILED);
    return ok({ text, model: answer.model, generatedAt: now.toString() });
  }
}
