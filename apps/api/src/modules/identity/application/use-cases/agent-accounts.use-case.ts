import { err, ok, parseId } from '@mondapac-drive/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { AGENT_ACCOUNT_VIEW } from '../../contracts/permissions';
import type { AccountRepository } from '../ports/account.repository';

/** The most account ids one call may name: one page of the agent hub's lists. */
export const MAX_AGENT_ACCOUNTS = 100;

export interface AgentAccountsInput {
  readonly accountIds: readonly string[];
}

/** What an admin of the agent hub sees of an agent's account. Personal data: never logged. */
export interface AgentAccountView {
  readonly accountId: Id<'Account'>;
  readonly displayName: string;
  readonly email: string;
  readonly status: 'active' | 'disabled';
}

export type AgentAccountsFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    };

export interface AgentAccountsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
}

/**
 * `agentAccounts`: the name, address and status of agent accounts, by id, for the agent hub's
 * admin screens (handoff 56). Rule `permissions [identity.agent-account.view]`. An id that is
 * unknown, of another Market or of another population is simply absent from the answer.
 */
export class AgentAccounts extends UseCase<
  AgentAccountsInput,
  ReadonlyMap<string, AgentAccountView>,
  AgentAccountsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.agent-accounts',
    rule: { kind: 'permissions', allOf: [AGENT_ACCOUNT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentAccountsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AgentAccountsInput,
  ): Promise<Result<ReadonlyMap<string, AgentAccountView>, AgentAccountsFailure>> {
    const ids = [...new Set(input.accountIds)];
    if (ids.length > MAX_AGENT_ACCOUNTS || ids.some((id) => !parseId(id).ok)) {
      return err({ code: 'validation.failed', fields: [{ path: 'accountIds', code: 'format' }] });
    }
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const views = new Map<string, AgentAccountView>();
        for (const id of ids) {
          const account = await this.deps.accounts.findById(market, id as Id<'Account'>);
          if (account === null || account.state.population !== 'agent') continue;
          views.set(id, {
            accountId: account.state.id,
            displayName: account.state.displayName,
            email: account.state.email.typed,
            status: account.state.status,
          });
        }
        return ok(views as ReadonlyMap<string, AgentAccountView>);
      },
      { readOnly: true },
    );
    return read;
  }
}
