import { createHash } from 'node:crypto';
import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  DISPATCH_MANAGE,
  OPERATIONS_MANAGE,
  PRICING_APPROVE,
  PRICING_PROPOSE,
  SETTINGS_VIEW,
} from '../../contracts/permissions';
import { changeDecidedAudit, changeProposedAudit } from '../../domain/audit-actions';
import {
  approve,
  categoryOf,
  CHANGE_STATUSES,
  effectiveFromOf,
  isSection,
  needsApproval,
  noteOf,
  propose,
  reject,
  timeline,
  withdraw,
  type ChangeStatus,
  type SettingCategory,
  type SettingChange,
  type SettingSection,
  type SettingValues,
} from '../../domain/change';
import { SettingsDomainError } from '../../domain/errors';
import type { SettingsDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  adminOf,
  CHANGE_NOT_FOUND,
  idOf,
  refusingBrokenRules,
  type SettingsFailure,
} from '../failure';
import type { LeafView, SectionContext } from '../ports';

/** How many past changes a settings page lists. */
export /** A value as JSON with every object's keys sorted, so equal values give equal text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * The SHA-256 of a change's canonical values as eight unsigned 32-bit words: what the audit log
 * keeps of the values (Hassan M2), so a row's values can be checked against the sealed log.
 */
export function valuesDigest(values: Readonly<Record<string, unknown>> | null): number[] {
  const digest = createHash('sha256').update(canonical(values)).digest();
  return Array.from({ length: 8 }, (_, word) => digest.readUInt32BE(word * 4));
}

const HISTORY_LIMIT = 20;

/** One settings page: the values in force with their defaults, and the section's changes. */
export interface SectionPage {
  readonly section: SettingSection;
  readonly category: SettingCategory;
  readonly needsApproval: boolean;
  readonly leaves: readonly LeafView[];
  readonly context: SectionContext;
  /** The change in force now; null when the section is at its defaults. */
  readonly inForce: SettingChange | null;
  /** Approved changes still to start, soonest first. */
  readonly scheduled: readonly SettingChange[];
  /** The change waiting for a second admin, if any. */
  readonly pending: SettingChange | null;
  /** The newest changes of the section, any status, newest first. */
  readonly history: readonly SettingChange[];
}

function sectionOf(value: unknown): SettingSection {
  if (!isSection(value)) {
    throw new SettingsDomainError('validation.failed', 'section is not a settings page');
  }
  return value;
}

function valuesOf(value: unknown): SettingValues | null {
  if (value === null) return null;
  if (typeof value !== 'object' || value === undefined || Array.isArray(value)) {
    throw new SettingsDomainError('validation.failed', 'values must be an object or null');
  }
  return value as SettingValues;
}

/** Refuses values the Market's rules do not allow, naming each issue (never a value). */
function assertValid(
  deps: SettingsDependencies,
  context: CallContext,
  section: SettingSection,
  values: SettingValues | null,
): void {
  const issues = deps.view.check(context.market.marketId, section, values);
  if (issues.length > 0) {
    throw new SettingsDomainError(
      'settings.invalid-value',
      'A value breaks the Market rules',
      issues,
    );
  }
}

async function pageOf(
  deps: SettingsDependencies,
  context: CallContext,
  section: SettingSection,
): Promise<Result<SectionPage, SettingsFailure>> {
  const { market } = context;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<
    { approved: SettingChange[]; history: SettingChange[]; pending: SettingChange[] },
    SettingsFailure
  >(
    market,
    async () =>
      ok({
        approved: await deps.changes.approved(market, section),
        history: await deps.changes.list(market, { section, limit: HISTORY_LIMIT }),
        pending: await deps.changes.list(market, { section, status: 'pending', limit: 1 }),
      }),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { inForce, scheduled } = timeline(read.value.approved, now);
  return ok({
    section,
    category: categoryOf(section),
    needsApproval: needsApproval(section),
    leaves: deps.view.leaves(market.marketId, section),
    context: deps.view.context(market.marketId),
    inForce,
    scheduled,
    pending: read.value.pending[0] ?? null,
    history: read.value.history,
  });
}

/** One settings page. Rule `permissions [settings.market.view]`. */
export class ViewSettingsSection extends UseCase<
  { readonly section: unknown },
  SectionPage,
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-settings-section',
    rule: { kind: 'permissions', allOf: [SETTINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly section: unknown },
  ): Promise<Result<SectionPage, SettingsFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    return refusingBrokenRules(() => pageOf(this.deps, context, sectionOf(input.section)));
  }
}

export interface ListChangesInput {
  readonly status?: unknown;
  readonly limit?: unknown;
}

/**
 * The newest changes of every section, or those of one status (the hub's "waiting for
 * approval"). Rule `permissions [settings.market.view]`.
 */
export class ListSettingChanges extends UseCase<
  ListChangesInput,
  readonly SettingChange[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.list-setting-changes',
    rule: { kind: 'permissions', allOf: [SETTINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ListChangesInput,
  ): Promise<Result<readonly SettingChange[], SettingsFailure>> {
    if (adminOf(context) === null) return Promise.resolve(err(ACCESS_DENIED));
    const deps = this.deps;
    return refusingBrokenRules(async () => {
      const status = input.status ?? undefined;
      if (status !== undefined && !(CHANGE_STATUSES as readonly unknown[]).includes(status)) {
        throw new SettingsDomainError('validation.failed', 'status is not a change status');
      }
      const limit = input.limit ?? 50;
      if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new SettingsDomainError('validation.failed', 'limit must be 1 to 100');
      }
      return deps.unitOfWork.run<readonly SettingChange[], SettingsFailure>(
        context.market,
        async () =>
          ok(
            await deps.changes.list(context.market, {
              ...(status === undefined ? {} : { status: status as ChangeStatus }),
              limit,
            }),
          ),
        { readOnly: true },
      );
    });
  }
}

export interface ProposeChangeInput {
  readonly section: unknown;
  readonly values: unknown;
  readonly effectiveFrom?: unknown;
  readonly note?: unknown;
}

/**
 * A change of one section of the caller's category, checked by the Market file's own rules
 * over the changes in force. A price change waits for a second admin (one pending change per
 * section); any other applies from `effectiveFrom` as proposed. Audited; this process applies
 * it at once, the others within the refresh interval.
 */
async function proposeChange(
  deps: SettingsDependencies,
  context: CallContext,
  category: SettingCategory,
  input: ProposeChangeInput,
): Promise<Result<SettingChange, SettingsFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err(ACCESS_DENIED);
  const { market } = context;
  const result = await refusingBrokenRules(async () => {
    const section = sectionOf(input.section);
    if (categoryOf(section) !== category) {
      throw new SettingsDomainError('validation.failed', `section is not a ${category} page`);
    }
    const values = valuesOf(input.values);
    const note = noteOf(input.note);
    const now = deps.clock.now();
    const timeZone = deps.view.context(market.marketId).timeZone;
    const effectiveFrom = effectiveFromOf(input.effectiveFrom, now, timeZone);
    assertValid(deps, context, section, values);
    const change = propose({
      id: deps.ids.next<'SettingChange'>(),
      section,
      values,
      effectiveFrom,
      note,
      by: admin,
      now,
    });
    return deps.unitOfWork.run<SettingChange, SettingsFailure>(market, async () => {
      if (change.status === 'pending') {
        const waiting = await deps.changes.list(market, { section, status: 'pending', limit: 1 });
        if (waiting.length > 0) {
          return err({
            code: 'settings.change-pending',
            message: 'This page already has a change waiting for approval',
          });
        }
      }
      await deps.changes.add(market, change);
      await deps.audit.record(
        context,
        changeProposedAudit.entry(change.id, {
          after: {
            section,
            status: change.status,
            effectiveFrom: change.effectiveFrom,
            resetToDefaults: values === null,
            valueCount: values === null ? 0 : Object.keys(values).length,
            valuesDigest: valuesDigest(values),
          },
        }),
      );
      return ok(change);
    });
  });
  if (result.ok && result.value.status === 'approved') await deps.view.refresh(market);
  return result;
}

/** Propose a rate card change. Rule `permissions [settings.pricing.propose]` (protected). */
export class ProposePriceChange extends UseCase<
  ProposeChangeInput,
  SettingChange,
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.propose-price-change',
    rule: { kind: 'permissions', allOf: [PRICING_PROPOSE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ProposeChangeInput,
  ): Promise<Result<SettingChange, SettingsFailure>> {
    return proposeChange(this.deps, context, 'pricing', input);
  }
}

/** Change the dispatch rules. Rule `permissions [settings.dispatch.manage]`. */
export class ChangeDispatchRules extends UseCase<
  ProposeChangeInput,
  SettingChange,
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-dispatch-rules',
    rule: { kind: 'permissions', allOf: [DISPATCH_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ProposeChangeInput,
  ): Promise<Result<SettingChange, SettingsFailure>> {
    return proposeChange(this.deps, context, 'dispatch', input);
  }
}

/**
 * Change service levels, booking windows, hours, recipient texts or service areas. Rule
 * `permissions [settings.operations.manage]` (protected).
 */
export class ChangeOperationsSettings extends UseCase<
  ProposeChangeInput,
  SettingChange,
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-operations-settings',
    rule: { kind: 'permissions', allOf: [OPERATIONS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ProposeChangeInput,
  ): Promise<Result<SettingChange, SettingsFailure>> {
    return proposeChange(this.deps, context, 'operations', input);
  }
}

export interface DecideChangeInput {
  readonly changeId: string;
  readonly note?: unknown;
  /**
   * Approve and reject only: the route's category, `pricing` (rate card), `operations`
   * (recipient texts) or `dispatch` (the cold-chain limit, package 81). Absent means pricing.
   */
  readonly category?: 'pricing' | 'operations' | 'dispatch';
}

type Decision = 'approve' | 'reject' | 'withdraw';

/**
 * Moves one change of the caller's category on: approve or reject a pending price change
 * (never one's own approval), or withdraw a change that has not started. A change of another
 * category answers not found. Audited.
 */
async function decideChange(
  deps: SettingsDependencies,
  context: CallContext,
  category: SettingCategory,
  decision: Decision,
  input: DecideChangeInput,
): Promise<Result<SettingChange, SettingsFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err(ACCESS_DENIED);
  const { market } = context;
  const result = await refusingBrokenRules(async () => {
    const changeId = idOf<'SettingChange'>(input.changeId, 'changeId');
    const note = noteOf(input.note);
    // Values checked against the rules in force now, outside the unit (no slow work inside it).
    const found = await deps.unitOfWork.run<SettingChange | null, SettingsFailure>(
      market,
      async () => ok(await deps.changes.findById(market, changeId)),
      { readOnly: true },
    );
    if (!found.ok) return found;
    const read = found.value;
    if (read === null || categoryOf(read.section) !== category) return err(CHANGE_NOT_FOUND);
    if (decision === 'approve') assertValid(deps, context, read.section, read.values);
    return deps.unitOfWork.run<SettingChange, SettingsFailure>(market, async () => {
      const change = await deps.changes.findById(market, changeId);
      if (change === null) return err(CHANGE_NOT_FOUND);
      const now = deps.clock.now();
      const next =
        decision === 'approve'
          ? approve(change, admin, now, note)
          : decision === 'reject'
            ? reject(change, admin, now, note)
            : withdraw(change, admin, now, note);
      // The change in force before this decision (read before the save moves it).
      const previous = timeline(await deps.changes.approved(market, change.section), now).inForce;
      await deps.changes.save(market, next, change.version);
      await deps.audit.record(
        context,
        changeDecidedAudit.entry(next.id, {
          before: {
            status: change.status,
            previousChangeId: previous === null ? null : previous.id,
          },
          after: {
            section: next.section,
            status: next.status,
            effectiveFrom: next.effectiveFrom,
            // Admin account ids are UUIDv7, as the session gave them.
            proposedBy: next.proposedBy as Id<'Account'>,
            valuesDigest: valuesDigest(next.values),
          },
        }),
      );
      return ok(next);
    });
  });
  if (result.ok && decision !== 'reject') await deps.view.refresh(market);
  return result;
}

/** A second admin approves a pending rate card or recipient text change. Rule `permissions [settings.pricing.approve]`. */
export class ApprovePriceChange extends UseCase<DecideChangeInput, SettingChange, SettingsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.approve-price-change',
    rule: { kind: 'permissions', allOf: [PRICING_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DecideChangeInput,
  ): Promise<Result<SettingChange, SettingsFailure>> {
    return decideChange(this.deps, context, input.category ?? 'pricing', 'approve', input);
  }
}

/** Another admin turns down a pending rate card or recipient text change. Rule `permissions [settings.pricing.approve]`. */
export class RejectPriceChange extends UseCase<DecideChangeInput, SettingChange, SettingsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.reject-price-change',
    rule: { kind: 'permissions', allOf: [PRICING_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DecideChangeInput,
  ): Promise<Result<SettingChange, SettingsFailure>> {
    return decideChange(this.deps, context, input.category ?? 'pricing', 'reject', input);
  }
}

/** Withdraw a price change not yet started. Rule `permissions [settings.pricing.propose]`. */
export class WithdrawPriceChange extends UseCase<
  DecideChangeInput,
  SettingChange,
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.withdraw-price-change',
    rule: { kind: 'permissions', allOf: [PRICING_PROPOSE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DecideChangeInput,
  ): Promise<Result<SettingChange, SettingsFailure>> {
    return decideChange(this.deps, context, 'pricing', 'withdraw', input);
  }
}

/** Withdraw a dispatch rules change not yet started. Rule `permissions [settings.dispatch.manage]`. */
export class WithdrawDispatchChange extends UseCase<
  DecideChangeInput,
  SettingChange,
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.withdraw-dispatch-change',
    rule: { kind: 'permissions', allOf: [DISPATCH_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DecideChangeInput,
  ): Promise<Result<SettingChange, SettingsFailure>> {
    return decideChange(this.deps, context, 'dispatch', 'withdraw', input);
  }
}

/** Withdraw an operations change not yet started. Rule `permissions [settings.operations.manage]`. */
export class WithdrawOperationsChange extends UseCase<
  DecideChangeInput,
  SettingChange,
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.withdraw-operations-change',
    rule: { kind: 'permissions', allOf: [OPERATIONS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DecideChangeInput,
  ): Promise<Result<SettingChange, SettingsFailure>> {
    return decideChange(this.deps, context, 'operations', 'withdraw', input);
  }
}
