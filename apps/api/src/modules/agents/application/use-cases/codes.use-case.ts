import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CODES_ISSUE } from '../../contracts/permissions';
import { codeIssuedAudit, codeRevokedAudit } from '../../domain/audit-actions';
import {
  canonicalCode,
  canonicalContact,
  CODE_STATUSES,
  contactHint,
  revoke,
  type CodeStatus,
  type ContactKind,
  type VerificationCode,
} from '../../domain/codes';
import { AgentsDomainError } from '../../domain/errors';
import { checkRate } from '../../domain/rates';
import { adminOf } from '../callers';
import type { AgentsDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  idOf,
  notFound,
  pageFrom,
  pageOf,
  refusingBrokenRules,
  type AgentsFailure,
  type Page,
} from '../failure';

export interface IssueCodeInput {
  readonly email?: unknown;
  readonly phone?: unknown;
  readonly expiresInHours?: unknown;
  readonly rateBps?: unknown;
}

/** The new code, answered once: only its hash is kept. */
export interface IssuedCode {
  readonly code: string;
  readonly stored: VerificationCode;
}

/**
 * A master admin issues a verification code bound to one person's email or phone (handoff 56).
 * Rule `permissions [agents.codes.issue]` (protected). The code is random (60 bits), answered
 * once and stored only as an HMAC; the contact only as an HMAC and a masked hint. Audited.
 */
export class IssueCode extends UseCase<IssueCodeInput, IssuedCode, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.issue-code',
    rule: { kind: 'permissions', allOf: [CODES_ISSUE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: IssueCodeInput,
  ): Promise<Result<IssuedCode, AgentsFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    const { secrets, codes, audit, clock, ids, unitOfWork } = this.deps;
    const settings = this.deps.settings.get(market.marketId);
    return refusingBrokenRules(async () => {
      const hasEmail = input.email !== undefined && input.email !== null;
      const hasPhone = input.phone !== undefined && input.phone !== null;
      if (hasEmail === hasPhone) {
        throw new AgentsDomainError('validation.failed', 'Give exactly one of email or phone');
      }
      const kind: ContactKind = hasEmail ? 'email' : 'phone';
      const contact = canonicalContact(kind, hasEmail ? input.email : input.phone, kind);
      const hours = input.expiresInHours ?? settings.codeTtlHours;
      if (
        typeof hours !== 'number' ||
        !Number.isInteger(hours) ||
        hours < 1 ||
        hours > settings.codeMaxTtlHours
      ) {
        throw new AgentsDomainError(
          'validation.failed',
          `expiresInHours must be 1 to ${settings.codeMaxTtlHours}`,
        );
      }
      const rateBps =
        input.rateBps === undefined || input.rateBps === null
          ? null
          : checkRate(input.rateBps, settings.maxRateBps);
      const code = secrets.newCode();
      const canonical = canonicalCode(code);
      if (canonical === null) throw new Error('IssueCode: the generator made a malformed code');
      const now = clock.now();
      const stored: VerificationCode = {
        id: ids.next<'VerificationCode'>(),
        codeHash: secrets.codeHash(market.marketId, canonical),
        contactKind: kind,
        contactHash: secrets.contactHash(market.marketId, kind, contact),
        contactHint: contactHint(kind, contact),
        rateBps,
        status: 'issued',
        issuedByAccountId: admin,
        issuedAt: now,
        expiresAt: now.add({ hours }),
        reservedUntil: null,
        reservationId: null,
        redeemedAt: null,
        agentId: null,
        revokedAt: null,
        revokedByAccountId: null,
        version: 1,
      };
      return unitOfWork.run<IssuedCode, AgentsFailure>(market, async () => {
        await codes.add(market, stored);
        await audit.record(
          context,
          codeIssuedAudit.entry(stored.id, {
            after: {
              contactKind: kind,
              rateBps,
              expiresAt: stored.expiresAt,
            },
          }),
        );
        return ok({ code, stored });
      });
    });
  }
}

export interface ListCodesInput {
  readonly status?: unknown;
  readonly cursor?: unknown;
  readonly limit?: unknown;
}

/** The codes issued, newest first. Rule `permissions [agents.codes.issue]`. Never a code. */
export class ListCodes extends UseCase<ListCodesInput, Page<VerificationCode>, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.list-codes',
    rule: { kind: 'permissions', allOf: [CODES_ISSUE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ListCodesInput,
  ): Promise<Result<Page<VerificationCode>, AgentsFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return refusingBrokenRules(async () => {
      const page = pageOf(input);
      const status = input.status ?? undefined;
      if (status !== undefined && !(CODE_STATUSES as readonly unknown[]).includes(status)) {
        throw new AgentsDomainError('validation.failed', 'status is not a code status');
      }
      const now = this.deps.clock.now();
      return this.deps.unitOfWork.run(
        market,
        async () => {
          const rows = await this.deps.codes.list(market, {
            ...(status === undefined ? {} : { status: status as CodeStatus }),
            now,
            ...(page.after === undefined ? {} : { after: page.after }),
            limit: page.limit + 1,
          });
          return ok(pageFrom(rows, page.limit, (row) => row));
        },
        { readOnly: true },
      );
    });
  }
}

/** A master admin withdraws an unused code. Rule `permissions [agents.codes.issue]`. Audited. */
export class RevokeCode extends UseCase<
  { readonly codeId: string },
  VerificationCode,
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.revoke-code',
    rule: { kind: 'permissions', allOf: [CODES_ISSUE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly codeId: string },
  ): Promise<Result<VerificationCode, AgentsFailure>> {
    const admin = adminOf(context);
    if (admin === null) return Promise.resolve(err(ACCESS_DENIED));
    const { market } = context;
    return refusingBrokenRules(() =>
      this.deps.unitOfWork.run<VerificationCode, AgentsFailure>(market, async () => {
        const code = await this.deps.codes.findById(
          market,
          idOf<'VerificationCode'>(input.codeId, 'codeId'),
        );
        if (code === null) return err(notFound('code'));
        const now = this.deps.clock.now();
        const revoked = revoke(code, admin, now);
        await this.deps.codes.save(market, revoked, code.version);
        await this.deps.audit.record(
          context,
          codeRevokedAudit.entry(code.id, { after: { revokedAt: now } }),
        );
        return ok(revoked);
      }),
    );
  }
}
