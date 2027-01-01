import { err, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { DELIVERY_VIEW } from '../../../delivery';
import { deliverySummarySystem } from '../../domain/copilot';
import { ACCESS_DENIED, type AssistantFailure } from '../failure';
import type { CopilotDependencies } from '../ports';
import { suggest, type Suggestion } from '../suggest';

/**
 * A short summary of one delivery for a support agent (capability `assistant.delivery-summary`).
 * On a click; never stored; changes nothing. Rule `permissions [delivery.delivery.view]`, admins
 * only.
 */
export class DeliverySummary extends UseCase<
  { readonly deliveryId: Id<'Delivery'> },
  Suggestion,
  AssistantFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.delivery-summary',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CopilotDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly deliveryId: Id<'Delivery'> },
  ): Promise<Result<Suggestion, AssistantFailure>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') return err(ACCESS_DENIED);
    const timeline = await this.deps.timelines.of(context, input.deliveryId);
    if (!timeline.ok) return timeline;
    const maxChars = this.deps.settings.get(context.market.marketId).copilot.summaryMaxChars;
    return suggest(this.deps, context, 'summary', {
      system: deliverySummarySystem(maxChars),
      input: timeline.value,
      maxChars,
    });
  }
}
