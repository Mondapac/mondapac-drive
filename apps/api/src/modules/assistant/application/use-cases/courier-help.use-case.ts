import { err, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ACCESS_DENIED, type AssistantFailure } from '../failure';
import { answerHelp, type HelpAnswer, type HelpQuery } from '../help';
import type { AssistantSettingsProvider } from '../ports';

/**
 * The courier app's help (package 103): deterministic search over the admin's articles, no
 * model. Rule `own-resources`, couriers only: any signed-in courier.
 */
export class CourierHelp extends UseCase<HelpQuery, HelpAnswer, AssistantFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.courier-help',
    rule: { kind: 'own-resources' },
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
    if (actor.kind !== 'authenticated' || actor.population !== 'courier') {
      return Promise.resolve(err(ACCESS_DENIED));
    }
    return Promise.resolve(answerHelp(this.settings, context.market.marketId, query, false));
  }
}
