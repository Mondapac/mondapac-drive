import { ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  isActiveCourierIn,
  type IsActiveCourierDependencies,
  type IsActiveCourierFailure,
  type IsActiveCourierInput,
} from './is-active-courier.use-case';

/**
 * `isActiveCourierAsSystem`: the same answer as `IsActiveCourier` for the Market's system actor,
 * so a job can check a courier again before handing them work (the dispatch planner's cut-off
 * release, Hassan, package 65). Rule `system`. Every miss answers `false` alike.
 */
export class IsActiveCourierSystem extends UseCase<
  IsActiveCourierInput,
  boolean,
  IsActiveCourierFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.is-active-courier-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IsActiveCourierDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: IsActiveCourierInput,
  ): Promise<Result<boolean, IsActiveCourierFailure>> {
    return ok(await isActiveCourierIn(context, input.accountId, this.deps));
  }
}
