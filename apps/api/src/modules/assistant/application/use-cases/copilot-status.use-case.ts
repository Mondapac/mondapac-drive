import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { DELIVERY_VIEW } from '../../../delivery';
import { ACCESS_DENIED, type AssistantFailure } from '../failure';
import type { CopilotModel } from '../ports';

export interface CopilotAvailability {
  readonly summary: boolean;
  readonly replyDraft: boolean;
}

/**
 * Which copilot buttons may be offered now (package 103). Rule `permissions
 * [delivery.delivery.view]`, admins only.
 */
export class CopilotStatus extends UseCase<
  Record<string, never>,
  CopilotAvailability,
  AssistantFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.copilot-status',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly model: CopilotModel,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<CopilotAvailability, AssistantFailure>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') return err(ACCESS_DENIED);
    return ok({
      summary: await this.model.available('summary', context),
      replyDraft: await this.model.available('reply-draft', context),
    });
  }
}
