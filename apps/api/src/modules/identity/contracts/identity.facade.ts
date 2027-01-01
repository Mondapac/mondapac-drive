import type { CallContext, Id, Population, Result } from '@mondapac-drive/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/**
 * Who the calling actor is (identity design 8.1 `describeActor`): ids and codes only, never a
 * name or an email. `merchantId` and `merchantState` are set for a merchant actor only; the
 * effective permission keys are sorted.
 */
export interface ActorDescription {
  readonly accountId: Id<'Account'>;
  readonly population: Population;
  readonly merchantId: Id<'Merchant'> | null;
  readonly roleId: string | null;
  readonly permissionKeys: readonly string[];
  readonly merchantState:
    'pending-verification' | 'pending-approval' | 'active' | 'suspended' | 'declined' | null;
  readonly secondFactorActive: boolean;
}

/** What an admin of the agent hub sees of an agent's account. Personal data: never logged. */
export interface AgentAccountView {
  readonly accountId: Id<'Account'>;
  readonly displayName: string;
  readonly email: string;
  readonly status: 'active' | 'disabled';
}

/** Why opening an agent's account failed: identity's own codes, for the join to pass on. */
export type RegisterAgentAccountRefusal =
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | { readonly code: 'password.rejected'; readonly rule: string }
  | { readonly code: 'identity.email-taken' }
  | { readonly code: 'request.busy'; readonly retryAfterSeconds: number }
  | { readonly code: 'access.unavailable' };

/**
 * The public facade of `identity` (identity design 8.1). Every method takes the caller's
 * `CallContext` first, unchanged, and is a thin call of one use case, so the gate runs (PF 6.4
 * row 2). Other modules inject {@link IDENTITY_FACADE}; they never read identity's tables.
 */
export interface IdentityFacade {
  /** Rule `own-resources`. */
  describeActor(context: CallContext): Promise<Result<ActorDescription, AccessDenied>>;

  /**
   * The address to mail a notice to, for the `system` caller only: an admin's or a courier's own
   * sign-in address. `null` when there is none to use: unknown, of another Market, a merchant's
   * integration account, disabled or not verified, all alike. Personal data: the caller uses it
   * for one send and never logs, stores or puts it in an event.
   */
  contactEmailOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<string | null, AccessDenied>>;

  /**
   * Whether `accountId` is an active courier account of the context's Market. Rule `permissions
   * [identity.courier-account.view]`: a dispatcher checks a courier before assigning a job.
   */
  isActiveCourier(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<boolean, AccessDenied>>;

  /** {@link isActiveCourier} for the Market's system actor (rule `system`). */
  isActiveCourierAsSystem(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<boolean, AccessDenied>>;

  /**
   * Which of `sessionIds` of `accountId` are live now (not revoked, expired or idle), for the
   * `system` caller only: notifications pushes only to the device of a live courier session.
   * `identity.unavailable` when the read failed; never an empty set for a failure.
   */
  liveSessionsOf(
    context: CallContext,
    accountId: Id<'Account'>,
    sessionIds: readonly string[],
  ): Promise<Result<ReadonlySet<string>, AccessDenied | { readonly code: 'identity.unavailable' }>>;

  /**
   * The first word of an active courier's display name, for the `system` caller only: the
   * recipient's tracking page shows it while the delivery runs (package 54). `null` for any
   * other account, all alike. Personal data: never logged or put in an event.
   */
  courierFirstNameOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<string | null, AccessDenied>>;

  /**
   * The caller's own sign-in address (rule `own-resources`): the agent hub checks it against a
   * verification code bound to an email when a signed-in agent account redeems one. Personal
   * data: used for one comparison, never logged or stored.
   */
  ownEmail(context: CallContext): Promise<Result<string, AccessDenied>>;

  /**
   * Opens an agent's account (handoff 56): active, verified, holding the agent system role.
   * Rule `anonymous`: only the agents module's join calls it, after it found and reserved the
   * person's verification code (`codeId`, the audit row's bound subject). The password is never
   * logged; the answer is the new account id.
   */
  registerAgentAccount(
    context: CallContext,
    input: {
      readonly codeId: string;
      readonly email: string;
      readonly displayName: string;
      readonly password: string;
    },
  ): Promise<
    Result<{ readonly accountId: Id<'Account'> }, AccessDenied | RegisterAgentAccountRefusal>
  >;

  /**
   * Names, addresses and statuses of agent accounts by id (at most 100). Rule `permissions
   * [identity.agent-account.view]`. Ids that name no agent account of the Market are absent.
   */
  agentAccounts(
    context: CallContext,
    accountIds: readonly string[],
  ): Promise<
    Result<
      ReadonlyMap<string, AgentAccountView>,
      AccessDenied | { readonly code: 'validation.failed' }
    >
  >;
}

/** Nest token of the {@link IdentityFacade}, provided and exported by `IdentityModule`. */
export const IDENTITY_FACADE = Symbol('IDENTITY_FACADE');
