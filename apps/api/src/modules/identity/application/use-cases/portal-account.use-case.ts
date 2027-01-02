import type { ApiKeyProfiles } from '../../../../platform/api-key-policy';
import { err, ok } from '@mondapac-drive/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  Result,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  PORTAL_API_KEY_MANAGE_KEY,
  PORTAL_PROFILE_MANAGE_KEY,
  type PortalRoleCode,
} from '../../contracts/portal-keys';
import {
  ApiKeyIssuedAudit,
  ApiKeyRevokedAudit,
  MerchantProfileUpdatedAudit,
} from '../../domain/audit';
import {
  hasForbiddenFormatting,
  parseMerchantName,
  parsePhone,
  type MerchantStateCode,
} from '../../domain/merchant';
import { API_KEY_LABEL_MAX, openSession } from '../../domain/session';
import { isWellFormedText } from '../../domain/well-formed-text';
import type { FieldProblem } from '../field-problem';
import { integrationAccountOf } from '../merchants/integration-account';
import { portalActor, portalRoleOf } from '../portal/portal-shared';
import type { AccountRepository } from '../ports/account.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type {
  MerchantMembershipRepository,
  MerchantRepository,
} from '../ports/merchant.repository';
import type { RoleAssignmentRepository, RoleRepository } from '../ports/role.repository';
import type { SecondFactorRepository } from '../ports/second-factor.repository';
import type { SessionTokens } from '../ports/session-secrets';
import type { SessionRepository } from '../ports/session.repository';
import type { MerchantPortalConfig } from '../../../../platform/market-config/merchant-portal-config';

/** The most live API keys a store may hold from its own portal. */
export const MAX_PORTAL_API_KEYS = 20;

const DENIED = Object.freeze({ code: 'access.denied' as const });
type Denied = { readonly code: 'access.denied' };

export interface PortalAccountDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly merchants: MerchantRepository;
  readonly memberships: MerchantMembershipRepository;
  readonly roles: Pick<RoleRepository, 'findById'>;
  readonly assignments: Pick<RoleAssignmentRepository, 'findByAccount'>;
  readonly factors: SecondFactorRepository;
  readonly sessions: SessionRepository;
  readonly sessionTokens: SessionTokens;
  readonly audit: AuditWriter;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

export interface PortalAccountView {
  readonly accountId: Id<'Account'>;
  readonly role: PortalRoleCode | null;
  readonly secondFactor: boolean;
  readonly merchant: {
    readonly id: Id<'Merchant'>;
    readonly name: string;
    readonly state: MerchantStateCode;
    readonly businessNumber: string | null;
    readonly contactPhone: string | null;
    readonly createdAt: Temporal.Instant;
    readonly declineReason: string | null;
  };
}

/** Who a portal person is, whatever the state of their store (package 106). */
export class ViewPortalAccount extends UseCase<Record<string, never>, PortalAccountView, Denied> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.view-portal-account',
    rule: { kind: 'own-resources' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PortalAccountDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<PortalAccountView, Denied>> {
    const actor = portalActor(context);
    if (actor === null) return err(DENIED);
    const { market } = context;
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<PortalAccountView, Denied>> => {
        const merchant = await this.deps.merchants.findById(market, actor.merchantId);
        if (merchant === null) return err(DENIED);
        const { state } = merchant;
        const factors = await this.deps.factors.activeAmong(market, [actor.accountId]);
        return ok({
          accountId: actor.accountId,
          role: (await portalRoleOf(this.deps, market, actor.accountId)).role,
          secondFactor: factors.has(actor.accountId),
          merchant: {
            id: state.id,
            name: state.name,
            state: state.state,
            businessNumber: state.businessNumber,
            contactPhone: state.contactPhone,
            createdAt: state.createdAt,
            declineReason: state.declineReason,
          },
        });
      },
      { readOnly: true },
    );
  }
}

export interface UpdateOwnMerchantInput {
  readonly name: string | null;
  /** An empty string removes it. Personal: never logged. */
  readonly contactPhone: string | null;
}

export type UpdateOwnMerchantFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'access.unavailable' }
  | Denied;

export class UpdateOwnMerchant extends UseCase<
  UpdateOwnMerchantInput,
  { readonly code: 'merchant.updated' },
  UpdateOwnMerchantFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.update-own-merchant',
    rule: { kind: 'permissions', allOf: [PORTAL_PROFILE_MANAGE_KEY] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PortalAccountDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: UpdateOwnMerchantInput,
  ): Promise<Result<{ readonly code: 'merchant.updated' }, UpdateOwnMerchantFailure>> {
    const actor = portalActor(context);
    if (actor === null) return err(DENIED);
    const { market } = context;
    const changes: { name?: string; contactPhone?: string | null } = {};
    if (input.name !== null) {
      const name = parseMerchantName(input.name);
      if (!name.ok) {
        return err({
          code: 'validation.failed',
          fields: [{ path: 'name', code: name.error.rule }],
        });
      }
      changes.name = name.value;
    }
    if (input.contactPhone !== null) {
      const empty = input.contactPhone.trim() === '';
      const phone = empty ? null : parsePhone(input.contactPhone);
      if (!empty && phone === null) {
        return err({
          code: 'validation.failed',
          fields: [{ path: 'contactPhone', code: 'format' }],
        });
      }
      changes.contactPhone = phone;
    }
    try {
      return await this.deps.unitOfWork.run(
        market,
        async (): Promise<
          Result<{ readonly code: 'merchant.updated' }, UpdateOwnMerchantFailure>
        > => {
          const merchant = await this.deps.merchants.findById(market, actor.merchantId);
          if (merchant === null) return err(DENIED);
          merchant.edit(changes);
          await this.deps.merchants.save(market, merchant);
          await this.deps.audit.record(
            context,
            MerchantProfileUpdatedAudit.entry(actor.merchantId, {
              after: { accountId: actor.accountId },
            }),
          );
          return ok({ code: 'merchant.updated' });
        },
      );
    } catch (error) {
      if (!(error instanceof StaleAggregateError)) throw error;
      return err({ code: 'access.unavailable' });
    }
  }
}

export interface PortalApiKeyRow {
  readonly keyId: Id<'Session'>;
  readonly label: string;
  readonly createdAt: Temporal.Instant;
  readonly lastSeenAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
}

export type PortalKeyFailure =
  { readonly code: 'feature.disabled' } | { readonly code: 'access.unavailable' } | Denied;

const KEY_RULE: AccessDeclaration['rule'] = {
  kind: 'permissions',
  allOf: [PORTAL_API_KEY_MANAGE_KEY],
};

export class ListPortalApiKeys extends UseCase<
  Record<string, never>,
  { readonly items: readonly PortalApiKeyRow[] },
  PortalKeyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.list-portal-api-keys',
    rule: KEY_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PortalAccountDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly items: readonly PortalApiKeyRow[] }, PortalKeyFailure>> {
    const actor = portalActor(context);
    if (actor === null) return err(DENIED);
    const { market } = context;
    if (!this.deps.policy.merchantPortal(market).features.apiKeys) {
      return err({ code: 'feature.disabled' });
    }
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<{ readonly items: readonly PortalApiKeyRow[] }, never>> => {
        const keys = await this.deps.sessions.listApiKeysOf(
          market,
          actor.merchantId,
          this.deps.clock.now(),
        );
        return ok({
          items: keys.map((key) => ({
            keyId: key.id,
            label: key.label ?? '',
            createdAt: key.createdAt,
            lastSeenAt: key.lastSeenAt,
            expiresAt: key.absoluteExpiresAt,
          })),
        });
      },
      { readOnly: true },
    );
  }
}

export interface IssuePortalApiKeyOutput {
  readonly code: 'api-key.issued';
  readonly keyId: Id<'Session'>;
  /** Answered once, never stored or logged. */
  readonly key: string;
  readonly expiresAt: Temporal.Instant;
}

export type IssuePortalApiKeyFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'api-key.limit' }
  | PortalKeyFailure;

export interface IssuePortalApiKeyDependencies extends PortalAccountDependencies {
  readonly apiKeyProfiles: ApiKeyProfiles;
}

/** A store owner issues a key of their own store, as an operator's issue does (package 106). */
export class IssuePortalApiKey extends UseCase<
  { readonly label: string },
  IssuePortalApiKeyOutput,
  IssuePortalApiKeyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.issue-portal-api-key',
    rule: KEY_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IssuePortalApiKeyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly label: string },
  ): Promise<Result<IssuePortalApiKeyOutput, IssuePortalApiKeyFailure>> {
    const actor = portalActor(context);
    if (actor === null) return err(DENIED);
    const { market } = context;
    if (!this.deps.policy.merchantPortal(market).features.apiKeys) {
      return err({ code: 'feature.disabled' });
    }
    const label = input.label.trim();
    if (label.length < 1 || label.length > API_KEY_LABEL_MAX) {
      return err({ code: 'validation.failed', fields: [{ path: 'label', code: 'length' }] });
    }
    if (!isWellFormedText(label) || hasForbiddenFormatting(label)) {
      return err({ code: 'validation.failed', fields: [{ path: 'label', code: 'characters' }] });
    }
    const lifetime = this.deps.policy.apiKeyLifetime(market);
    if (lifetime === null) return err({ code: 'access.unavailable' });
    try {
      return await this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<IssuePortalApiKeyOutput, IssuePortalApiKeyFailure>> => {
          const now = this.deps.clock.now();
          const merchant = await this.deps.merchants.findById(market, actor.merchantId);
          if (merchant === null || !merchant.isActive) return err(DENIED);
          const live = await this.deps.sessions.listApiKeysOf(market, actor.merchantId, now);
          if (live.length >= MAX_PORTAL_API_KEYS) return err({ code: 'api-key.limit' });
          const accountId = await integrationAccountOf(this.deps, market, actor.merchantId);
          if (accountId === null) return err({ code: 'access.unavailable' });
          merchant.touch();
          await this.deps.merchants.save(market, merchant);
          const issued = this.deps.sessionTokens.issue('api-key');
          const session = openSession({
            id: this.deps.ids.next<'Session'>(),
            marketId: market.marketId,
            accountId,
            population: 'merchant',
            merchantId: actor.merchantId,
            transport: 'api-key',
            label,
            lifetime,
            now,
          });
          await this.deps.sessions.add(market, session, issued.tokenHash);
          // A managed key: the Market's API switch and limit hold on the older routes too.
          await this.deps.apiKeyProfiles.createDefault(context, {
            keyId: session.id,
            merchantId: actor.merchantId,
          });
          await this.deps.audit.record(
            context,
            ApiKeyIssuedAudit.entry(session.id, {
              after: { merchantId: actor.merchantId, accountId },
            }),
          );
          return ok({
            code: 'api-key.issued',
            keyId: session.id,
            key: issued.token,
            expiresAt: session.absoluteExpiresAt,
          });
        },
      );
    } catch (error) {
      if (!(error instanceof StaleAggregateError)) throw error;
      return err({ code: 'access.unavailable' });
    }
  }
}

export class RevokePortalApiKey extends UseCase<
  { readonly keyId: Id<'Session'> },
  { readonly code: 'api-key.revoked' },
  { readonly code: 'api-key.unknown' } | PortalKeyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.revoke-portal-api-key',
    rule: KEY_RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PortalAccountDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly keyId: Id<'Session'> },
  ): Promise<
    Result<
      { readonly code: 'api-key.revoked' },
      { readonly code: 'api-key.unknown' } | PortalKeyFailure
    >
  > {
    const actor = portalActor(context);
    if (actor === null) return err(DENIED);
    const { market } = context;
    // Revoking stays possible when the feature is switched off.
    return this.deps.unitOfWork.run(
      market,
      async (): Promise<
        Result<{ readonly code: 'api-key.revoked' }, { readonly code: 'api-key.unknown' }>
      > => {
        const key = await this.deps.sessions.findById(market, input.keyId);
        if (
          key === null ||
          key.transport !== 'api-key' ||
          key.merchantId !== actor.merchantId ||
          key.revokedAt !== null ||
          !(await this.deps.sessions.revoke(
            market,
            key.id,
            key.accountId,
            'api-key-revoked',
            this.deps.clock.now(),
          ))
        ) {
          return err({ code: 'api-key.unknown' });
        }
        await this.deps.audit.record(
          context,
          ApiKeyRevokedAudit.entry(key.id, { after: { merchantId: actor.merchantId } }),
        );
        return ok({ code: 'api-key.revoked' });
      },
    );
  }
}

/** The features and limits the portal shows (package 106). Rule `own-resources`: settings only. */
export class ViewPortalFeatures extends UseCase<
  Record<string, never>,
  {
    readonly features: MerchantPortalConfig['features'];
    readonly limits: { readonly maxImportRows: number; readonly maxTeamMembers: number };
  },
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.view-portal-features',
    rule: { kind: 'own-resources' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: { readonly policy: IdentityMarketPolicy },
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    const portal = this.deps.policy.merchantPortal(context.market);
    return Promise.resolve(
      ok({
        features: portal.features,
        limits: {
          maxImportRows: portal.maxImportRows,
          maxTeamMembers: portal.maxTeamMembers,
        },
      }),
    );
  }
}
