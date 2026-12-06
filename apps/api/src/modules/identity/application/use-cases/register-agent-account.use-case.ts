import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac-drive/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { Account } from '../../domain/account';
import { accountRoleAssigned } from '../../domain/audit';
import { parseDisplayName } from '../../domain/display-name';
import { parseEmailAddress } from '../../domain/email-address';
import {
  checkNewPassword,
  MAX_PASSWORD_BYTES,
  type PasswordRejected,
} from '../../domain/password-policy';
import { RoleAssignment } from '../../domain/role';
import type { FieldProblem } from '../field-problem';
import type { AccountRepository } from '../ports/account.repository';
import type { CommonPasswordList } from '../ports/common-password-list';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { PasswordHasher, PasswordHasherBusy } from '../ports/password-hasher';
import type { RoleAssignmentRepository, RoleRepository } from '../ports/role.repository';

export interface RegisterAgentAccountInput {
  /**
   * The agent hub's verification code the join presented, already checked and reserved by the
   * caller: the audit row's bound subject (the actor is anonymous).
   */
  readonly codeId: string;
  readonly email: string;
  readonly displayName: string;
  readonly password: string;
}

export interface RegisterAgentAccountOutput {
  readonly accountId: Id<'Account'>;
}

export type RegisterAgentAccountFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | PasswordRejected
  | { readonly code: 'identity.email-taken' }
  | PasswordHasherBusy
  | { readonly code: 'access.unavailable' };

export interface RegisterAgentAccountDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly roles: Pick<RoleRepository, 'findSystemRole'>;
  readonly assignments: Pick<RoleAssignmentRepository, 'add'>;
  readonly hasher: PasswordHasher;
  readonly commonPasswords: CommonPasswordList;
  readonly audit: AuditWriter;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

const UNAVAILABLE = Object.freeze({ code: 'access.unavailable' as const });

/**
 * Opens an agent's (marketer's) account (handoff 56). Rule `anonymous`: only the agent hub's
 * join calls it, in process, after it found the person's verification code usable and reserved
 * it; HTTP never reaches it. The code, not this call, is what lets a person in.
 *
 * 1. Outside any unit: the address, the name (HF13), the password's rules, then its hash (6.5).
 * 2. One SERIALIZABLE unit: no agent account holds the address (`identity.email-taken`); the
 *    agent scope's system role exists; the account `active` and verified, and the founding
 *    assignment of that role. Audit `identity.account-role.assigned` (agent scope, founding),
 *    `ANONYMOUS` bound to the code.
 *
 * The password, the address and the name are never logged.
 */
export class RegisterAgentAccount extends UseCase<
  RegisterAgentAccountInput,
  RegisterAgentAccountOutput,
  RegisterAgentAccountFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.register-agent-account',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('RegisterAgentAccount');

  constructor(
    gate: UseCaseGate,
    private readonly deps: RegisterAgentAccountDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RegisterAgentAccountInput,
  ): Promise<Result<RegisterAgentAccountOutput, RegisterAgentAccountFailure>> {
    const { market } = context;
    const { policy } = this.deps;
    const codeId = parseId(input.codeId);
    if (!codeId.ok) throw new TypeError('RegisterAgentAccount: the code id must be an id');
    const fields: FieldProblem[] = [];
    const email = parseEmailAddress(input.email);
    if (!email.ok) fields.push({ path: 'email', code: 'format' });
    const name = parseDisplayName(input.displayName);
    if (!name.ok) fields.push({ path: 'displayName', code: name.error.rule });
    if (
      typeof input.password !== 'string' ||
      Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES
    ) {
      fields.push({ path: 'password', code: 'length' });
    }
    if (!email.ok || !name.ok || fields.length > 0) {
      return err({ code: 'validation.failed', fields });
    }
    const displayName = name.value;
    const checked = checkNewPassword(
      input.password,
      policy.passwordRules(market),
      { email: email.value.normalized, displayName },
      (comparable) => this.deps.commonPasswords.isCommon(comparable),
    );
    if (!checked.ok) return err(checked.error);
    const hashed = await this.deps.hasher.hash(input.password);
    if (!hashed.ok) return err(hashed.error);

    type Closed =
      | { readonly kind: 'opened'; readonly accountId: Id<'Account'> }
      | { readonly kind: 'taken' }
      | { readonly kind: 'no-role' };
    const closed = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<Closed, never>> => {
        const now = this.deps.clock.now();
        if (
          (await this.deps.accounts.findByEmail(market, 'agent', email.value.normalized)) !== null
        ) {
          return ok({ kind: 'taken' });
        }
        const role = await this.deps.roles.findSystemRole(market, 'agent');
        if (role === null || !role.isSystem) return ok({ kind: 'no-role' });
        const account = Account.registerAgent({
          id: this.deps.ids.next<'Account'>(),
          marketId: market.marketId,
          email: email.value,
          displayName,
          passwordHash: hashed.value,
          now,
        });
        const added = await this.deps.accounts.add(market, account);
        if (!added.ok) return ok({ kind: 'taken' });
        const accountId = account.state.id;
        await this.deps.assignments.add(
          market,
          RoleAssignment.found({
            id: this.deps.ids.next<'RoleAssignment'>(),
            account: { id: accountId, marketId: market.marketId, population: 'agent' },
            role,
            now,
          }),
        );
        await this.deps.audit.record(
          context,
          accountRoleAssigned(accountId, {
            accountId,
            boundSubjectId: codeId.value,
            roleId: role.state.id,
            scope: 'agent',
            founding: true,
          }),
        );
        return ok({ kind: 'opened', accountId });
      },
      { isolation: 'serializable' },
    );
    if (!closed.ok) return err(UNAVAILABLE);
    const outcome = closed.value;
    this.#logger.log({
      msg: 'identity.register-agent-account',
      outcome: outcome.kind,
      codeId: codeId.value,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome.kind === 'taken') return err({ code: 'identity.email-taken' });
    if (outcome.kind === 'no-role') return err(UNAVAILABLE);
    return ok({ accountId: outcome.accountId });
  }
}
