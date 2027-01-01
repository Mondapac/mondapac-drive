import { defineEvent, eventField, type Population } from '@mondapac-drive/shared-kernel';

/**
 * The populations the v1 account events name. The agent population (handoff 56) came later:
 * its accounts' status, name and role changes record no identity event (the agent hub keeps its
 * own), so the v1 field lists stay as their consumers know them.
 */
export const EVENT_POPULATIONS_V1 = ['admin', 'merchant', 'courier'] as const;
export type EventPopulationV1 = (typeof EVENT_POPULATIONS_V1)[number];

/** Whether a v1 account event may name the population. */
export const inV1Events = (population: Population): population is EventPopulationV1 =>
  (EVENT_POPULATIONS_V1 as readonly string[]).includes(population);
import type { EventDefinition } from '@mondapac-drive/shared-kernel';

/**
 * The purposes and invitation kinds the v1 link and invitation events name. The merchant portal
 * (package 106) came later and publishes its own types, so these field lists stay as their
 * consumers know them.
 */
export const EVENT_LINK_PURPOSES_V1 = ['reset-password', 'enrol-second-factor'] as const;
export const EVENT_INVITATION_KINDS_V1 = ['admin', 'courier'] as const;

/** The purposes of a one-time link (identity design 3.7; data design 3.7). */
export const LINK_PURPOSES = ['reset-password', 'enrol-second-factor', 'verify-email'] as const;

/**
 * A one-time link was requested (identity design 3.7 and 6.6): the row exists without a token;
 * identity's own mail handler mints the token, sends the mail and stores the hash (9). Not
 * recorded when the mail counters refused the mail (Mojtaba, item 3): the request's verdict
 * travels in the unit, and the handler never reads a counter.
 */
export const OneTimeLinkRequested = defineEvent({
  type: 'identity.one-time-link-requested.v1',
  aggregateType: 'one-time-link',
  payload: {
    linkId: eventField.id(),
    accountId: eventField.id(),
    purpose: eventField.enumOf(EVENT_LINK_PURPOSES_V1),
  },
});

/** A store's sign-up asked to verify its email address (package 106). Ids only. */
export const EmailVerificationRequested = defineEvent({
  type: 'identity.email-verification-requested.v1',
  aggregateType: 'one-time-link',
  payload: { linkId: eventField.id(), accountId: eventField.id() },
});

/** Why an account's password was replaced (identity design 3.5, 3.7, 8.2; slice 4). */
export const PASSWORD_CHANGE_CAUSES = ['reset', 'change'] as const;

/**
 * The account's password was replaced (identity design 3.7, 6.5, 8.2; slice 4): through a reset
 * link (`reset`) or by the signed-in holder with the current password (`change`). In the same unit
 * the account's sessions were revoked (all of them on a reset, all but the rotated current one on
 * a change). Drives the "password changed" notice (`ux.md` E13). Ids and codes only.
 */
export const AccountPasswordChanged = defineEvent({
  type: 'identity.account-password-changed.v1',
  aggregateType: 'account',
  payload: {
    accountId: eventField.id(),
    cause: eventField.enumOf(PASSWORD_CHANGE_CAUSES),
  },
});

/**
 * The holder changed the own display name (profile package). Ids and codes only: the name is
 * personal data and never goes into an event.
 */
export const AccountDisplayNameChanged = defineEvent({
  type: 'identity.account-display-name-changed.v1',
  aggregateType: 'account',
  payload: {
    accountId: eventField.id(),
    population: eventField.enumOf(EVENT_POPULATIONS_V1),
  },
});

/**
 * The holder signed out every other session of the own account from "Signed-in devices"
 * (profile package 4; Hassan's follow-up). Recorded only when at least one session was ended.
 * Drives the "your other devices were signed out" notice, so a holder whose session was taken
 * learns of it. Ids only.
 */
export const AccountOtherSessionsSignedOut = defineEvent({
  type: 'identity.account-other-sessions-signed-out.v1',
  aggregateType: 'account',
  payload: { accountId: eventField.id() },
});

/** The kinds of an invitation: an admin, a courier, or a person of a store (package 106). */
export const INVITATION_KINDS = ['admin', 'courier', 'merchant-user'] as const;

/**
 * An invitation was issued (identity design 3.4, 8.2; slice 7b: the first-admin routine; a re-send
 * from slice 8b). The row exists without a token; identity's own mail handler mints the token,
 * sends the mail and stores the hash and the expiry (6.6). Ids and codes only: never the invited
 * address or a name.
 */
export const InvitationIssued = defineEvent({
  type: 'identity.invitation-issued.v1',
  aggregateType: 'invitation',
  payload: {
    invitationId: eventField.id(),
    kind: eventField.enumOf(EVENT_INVITATION_KINDS_V1),
  },
});

/**
 * An invitation was accepted (identity design 3.4, 8.2; slice 7b): the account named here was
 * created, with its assignment (and, for an admin, its active second factor), in the same unit.
 */
export const InvitationAccepted = defineEvent({
  type: 'identity.invitation-accepted.v1',
  aggregateType: 'invitation',
  payload: {
    invitationId: eventField.id(),
    kind: eventField.enumOf(EVENT_INVITATION_KINDS_V1),
    accountId: eventField.id(),
  },
});

/** An invitation to a person of a store was issued or re-sent (package 106). Ids only. */
export const PortalInvitationIssued = defineEvent({
  type: 'identity.portal-invitation-issued.v1',
  aggregateType: 'invitation',
  payload: { invitationId: eventField.id() },
});

/** A person of a store accepted an invitation: the account named here was created. */
export const PortalInvitationAccepted = defineEvent({
  type: 'identity.portal-invitation-accepted.v1',
  aggregateType: 'invitation',
  payload: { invitationId: eventField.id(), accountId: eventField.id() },
});

/** A pending invitation to a person of a store was revoked or replaced. */
export const PortalInvitationRevoked = defineEvent({
  type: 'identity.portal-invitation-revoked.v1',
  aggregateType: 'invitation',
  payload: { invitationId: eventField.id() },
});

/** What a store's portal person is told by mail, outside the password flows (package 106). */
export const MERCHANT_NOTICES = [
  'sign-up-attempted',
  'approved',
  'declined',
  'suspended',
  'reinstated',
] as const;
export type MerchantNotice = (typeof MERCHANT_NOTICES)[number];

/**
 * A portal person is to be told something about the store. Its own aggregate, one per notice: an
 * id and a code only, never a name, an address or a reason.
 */
export const MerchantNoticeRequested = defineEvent({
  type: 'identity.merchant-notice-requested.v1',
  aggregateType: 'merchant-notice',
  payload: {
    accountId: eventField.id(),
    notice: eventField.enumOf(MERCHANT_NOTICES),
  },
});

/**
 * What happened to a second factor (identity design 3.6, 6.8, 8.2): `activated` (an enrolment
 * completed, inside an invitation's acceptance or from a link), `replaced` (a new device swapped
 * in), `recovery-codes-regenerated`, `reset` (the factor returned to `none`) and `locked` (HF2:
 * the `second-factor.account` counter reached its limit; the event sends the alert mail).
 */
export const SECOND_FACTOR_CHANGES = [
  'activated',
  'replaced',
  'recovery-codes-regenerated',
  'reset',
  'locked',
] as const;
export type SecondFactorChange = (typeof SECOND_FACTOR_CHANGES)[number];

/**
 * A second factor changed (identity design 3.6, 8.2; slice 7b). Ids and a code only: never the
 * secret, a code or a recovery code. Drives the mail of `replaced`, `reset` and `locked` (9).
 */
export const SecondFactorChanged = defineEvent({
  type: 'identity.second-factor-changed.v1',
  aggregateType: 'second-factor',
  payload: {
    accountId: eventField.id(),
    change: eventField.enumOf(SECOND_FACTOR_CHANGES),
  },
});

/**
 * An admin or courier account was disabled by an admin (identity design 3.1, 8.2; slice 8b). In
 * the same unit every session of the account was revoked and its open challenges voided. Ids and
 * a code only.
 */
export const AccountDisabled = defineEvent({
  type: 'identity.account-disabled.v1',
  aggregateType: 'account',
  payload: {
    accountId: eventField.id(),
    population: eventField.enumOf(EVENT_POPULATIONS_V1),
  },
});

/** A disabled account was enabled again by an admin (identity design 3.1, 8.2; slice 8b). */
export const AccountEnabled = defineEvent({
  type: 'identity.account-enabled.v1',
  aggregateType: 'account',
  payload: {
    accountId: eventField.id(),
    population: eventField.enumOf(EVENT_POPULATIONS_V1),
  },
});

/** The scopes of a role, as an event names them (v1: agent-scope roles record no event). */
export const ROLE_ASSIGNMENT_SCOPES = ['platform', 'merchant', 'courier'] as const;

/**
 * An account's role was changed by another account (identity design 8.2; slice 8a-2 for admins,
 * 11 for Staff). Not recorded for a founding assignment or for the assignment an invitation's
 * acceptance creates: `invitation-accepted` names that. Ids and codes only, never a role's name
 * (R5).
 */
export const AccountRoleChanged = defineEvent({
  type: 'identity.account-role-changed.v1',
  aggregateType: 'role-assignment',
  payload: {
    accountId: eventField.id(),
    scope: eventField.enumOf(ROLE_ASSIGNMENT_SCOPES),
    previousRoleId: eventField.id(),
    roleId: eventField.id(),
  },
});

/**
 * A custom role was created, edited or deleted in the role editor (identity design 8.2, 5.4 R5;
 * slice 10). Ids, scope and permission keys only: the role's name is personal free text and has
 * no path into an event. `addedKeys` and `removedKeys` are
 * the keys the change put in and took out (a created role adds all its keys, a deleted one
 * removes all).
 */
const ROLE_CHANGE_PAYLOAD = {
  roleId: eventField.id(),
  scope: eventField.enumOf(ROLE_ASSIGNMENT_SCOPES),
  addedKeys: eventField.listOf(eventField.permissionKey()),
  removedKeys: eventField.listOf(eventField.permissionKey()),
} as const;

export const RoleCreated = defineEvent({
  type: 'identity.role-created.v1',
  aggregateType: 'role',
  payload: ROLE_CHANGE_PAYLOAD,
});

export const RoleUpdated = defineEvent({
  type: 'identity.role-updated.v1',
  aggregateType: 'role',
  payload: ROLE_CHANGE_PAYLOAD,
});

export const RoleDeleted = defineEvent({
  type: 'identity.role-deleted.v1',
  aggregateType: 'role',
  payload: ROLE_CHANGE_PAYLOAD,
});

/**
 * A pending invitation was revoked by the inviter's side (identity design 3.4, 8.2; slice 8b), or
 * replaced by a new issue for the same address (item G). Ids and codes only.
 */
export const InvitationRevoked = defineEvent({
  type: 'identity.invitation-revoked.v1',
  aggregateType: 'invitation',
  payload: {
    invitationId: eventField.id(),
    kind: eventField.enumOf(EVENT_INVITATION_KINDS_V1),
  },
});

/**
 * Every event identity publishes, declared with `defineEvent` (platform persistence design
 * 5.3; identity design 8.2) and registered with the event catalogue by `IdentityModule`. Each
 * new type changes the catalogue snapshot (`apps/api/test/contracts/event-catalogue.snapshot.json`).
 */
export const IDENTITY_EVENTS: readonly EventDefinition[] = [
  OneTimeLinkRequested,
  AccountPasswordChanged,
  AccountDisplayNameChanged,
  AccountOtherSessionsSignedOut,
  InvitationIssued,
  InvitationAccepted,
  SecondFactorChanged,
  AccountDisabled,
  AccountEnabled,
  AccountRoleChanged,
  RoleCreated,
  RoleUpdated,
  RoleDeleted,
  InvitationRevoked,
  MerchantNoticeRequested,
  EmailVerificationRequested,
  PortalInvitationIssued,
  PortalInvitationAccepted,
  PortalInvitationRevoked,
];
