import { err, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { DELIVERY_VIEW } from '../../../delivery';
import { replyDraftInput, replyDraftSystem, type ReplyAudience } from '../../domain/copilot';
import { ACCESS_DENIED, INVALID_INPUT, type AssistantFailure } from '../failure';
import type { CopilotDependencies } from '../ports';
import { suggest, type Suggestion } from '../suggest';

export interface ReplyDraftRequest {
  readonly deliveryId: Id<'Delivery'>;
  readonly audience: ReplyAudience;
  readonly language: string;
}

/**
 * A draft reply to a merchant or a recipient about one delivery (capability
 * `assistant.reply-draft`): the human checks, copies and sends it. Never stored; changes nothing.
 * Rule `permissions [delivery.delivery.view]`, admins only.
 */
export class ReplyDraft extends UseCase<ReplyDraftRequest, Suggestion, AssistantFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.reply-draft',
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
    input: ReplyDraftRequest,
  ): Promise<Result<Suggestion, AssistantFailure>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') return err(ACCESS_DENIED);
    const { copilot } = this.deps.settings.get(context.market.marketId);
    if (!copilot.replyLanguages.includes(input.language)) return err(INVALID_INPUT);
    const timeline = await this.deps.timelines.of(context, input.deliveryId);
    if (!timeline.ok) return timeline;
    return suggest(this.deps, context, 'reply-draft', {
      system: replyDraftSystem(input.audience, input.language, copilot.replyMaxChars),
      input: replyDraftInput(input.audience, input.language, timeline.value),
      maxChars: copilot.replyMaxChars,
    });
  }
}
