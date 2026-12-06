import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { firstNameOf } from '../../domain/display-name';
import type { AccountRepository } from '../ports/account.repository';

/** Whose first name is wanted: a courier's. */
export interface CourierFirstNameInput {
  readonly accountId: Id<'Account'>;
}

export type CourierFirstNameFailure = { readonly code: 'access.denied' };

export interface CourierFirstNameOfDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
}

/**
 * `courierFirstNameOf` (package 54): the first word of an active courier's display name, which a
 * recipient's tracking page shows from assignment until the delivery ends. Never the rest of
 * the name. Rule `system`. Answers `null` for anything but an active courier account of the
 * context's Market, all alike, and when the read fails. Personal data: the caller keeps it only
 * while the delivery runs and never logs it or puts it in an event.
 */
export class CourierFirstNameOf extends UseCase<
  CourierFirstNameInput,
  string | null,
  CourierFirstNameFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.courier-first-name-of',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierFirstNameOfDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CourierFirstNameInput,
  ): Promise<Result<string | null, CourierFirstNameFailure>> {
    const { market } = context;
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.accounts.findById(market, input.accountId)),
      { readOnly: true },
    );
    if (!read.ok) return ok(null);
    const account = read.value;
    const usable =
      account !== null &&
      account.state.population === 'courier' &&
      account.state.status === 'active';
    return ok(usable ? firstNameOf(account.state.displayName) : null);
  }
}
