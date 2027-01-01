import { err, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { DELIVERY_VIEW } from '../../../delivery';
import { ACCESS_DENIED, type AssistantFailure } from '../failure';
import { answerHelp, type HelpAnswer, type HelpQuery } from '../help';
import type { AssistantSettingsProvider } from '../ports';

/**
 * An admin tries the courier help, also while it is off. Rule `permissions
 * [delivery.delivery.view]`, admins only.
 */
export class HelpPreview extends UseCase<HelpQuery, HelpAnswer, AssistantFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.help-preview',
    rule: { kind: 'permissions', allOf: [DELIVERY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly settings: AssistantSettingsProvider,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: HelpQuery,
  ): Promise<Result<HelpAnswer, AssistantFailure>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return Promise.resolve(err(ACCESS_DENIED));
    }
    return Promise.resolve(answerHelp(this.settings, context.market.marketId, query, true));
  }
}
