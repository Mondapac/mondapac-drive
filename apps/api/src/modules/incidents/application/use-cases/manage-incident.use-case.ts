import {
  err,
  money,
  ok,
  type AuditEntry,
  type CallContext,
  type Id,
  type PendingEvent,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CREDIT_APPROVE, CREDIT_PROPOSE, INCIDENT_MANAGE } from '../../contracts/permissions';
import {
  courierAdjustedAudit,
  creditDecidedAudit,
  incidentResolvedAudit,
  incidentStatusAudit,
} from '../../domain/audit-actions';
import { IncidentsDomainError } from '../../domain/errors';
import {
  evidenceOf,
  MAX_EVIDENCE,
  type Activity,
  type ActivityKind,
  type Evidence,
  type EvidenceKind,
} from '../../domain/evidence';
import {
  creditApprovedEvent,
  incidentClosedEvent,
  incidentResolvedEvent,
} from '../../domain/events';
import {
  assign,
  checkAdjustment,
  close,
  courierOf,
  decideCredit,
  MAX_TEXT,
  recordAdjustment,
  reopen,
  resolve,
  textOf,
  type Incident,
  type IncidentRules,
} from '../../domain/incident';
import { adminOf } from '../callers';
import type { IncidentsDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  CONFLICT,
  CREDIT_HELD,
  INCIDENT_NOT_FOUND,
  refusingBrokenRules,
  type IncidentsFailure,
} from '../failure';

/** Every step names the incident and the version the admin saw. */
export interface IncidentStep {
  readonly incidentId: Id<'Incident'>;
  readonly expectedVersion: number;
}

/** What one change writes besides the incident: its timeline step, audit, events, evidence. */
interface Change {
  readonly incident: Incident;
  readonly activity: Omit<Activity, 'id' | 'occurredAt' | 'actor'>;
  readonly audit?: AuditEntry;
  readonly events?: readonly PendingEvent[];
  readonly evidence?: readonly Evidence[];
}

type Apply = (
  incident: Incident,
  admin: string,
  rules: IncidentRules,
) => Promise<Change | IncidentsFailure> | Change | IncidentsFailure;

const isFailure = (value: Change | IncidentsFailure): value is IncidentsFailure => 'code' in value;

/**
 * One admin step on an incident: in one unit, read it, refuse a stale version, apply the
 * domain step, store it (refused when another incident of the delivery holds a credit), and
 * write its timeline step, audit entry, events and evidence.
 */
async function step(
  deps: IncidentsDependencies,
  context: CallContext,
  input: IncidentStep,
  apply: Apply,
  prepare?: (incident: Incident, admin: string) => Promise<IncidentsFailure | undefined>,
): Promise<Result<Incident, IncidentsFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err(ACCESS_DENIED);
  const { market } = context;
  const { rules } = deps.settings.get(market.marketId);
  return refusingBrokenRules(() =>
    deps.unitOfWork.run<Incident, IncidentsFailure>(market, async () => {
      const incident = await deps.incidents.findById(market, input.incidentId);
      if (incident === undefined) return err(INCIDENT_NOT_FOUND);
      if (incident.version !== input.expectedVersion) return err(CONFLICT);
      const refused = await prepare?.(incident, admin);
      if (refused !== undefined) return err(refused);
      const change = await apply(incident, admin, rules);
      if (isFailure(change)) return err(change);
      if (!(await deps.incidents.update(market, change.incident, incident.version))) {
        return err(CONFLICT);
      }
      const now = change.incident.updatedAt;
      await deps.incidents.addActivity(market, incident.id, [
        {
          ...change.activity,
          id: deps.ids.next<'IncidentActivity'>(),
          actor: admin,
          occurredAt: now,
        },
      ]);
      if (change.evidence !== undefined && change.evidence.length > 0) {
        await deps.incidents.addEvidence(market, incident.id, change.evidence);
      }
      if (change.audit !== undefined) await deps.audit.record(context, change.audit);
      if (change.events !== undefined && change.events.length > 0) {
        await deps.outbox.append(context, change.events);
      }
      return ok(change.incident);
    }),
  );
}

const activity = (
  kind: ActivityKind,
  note: string | null = null,
  data: Activity['data'] = null,
): Change['activity'] => ({ kind, note, data });

/**
 * Takes an incident: the admin (or the named admin) becomes its owner, and an open incident
 * moves to investigating. Rule `permissions [incidents.incident.manage]`.
 */
export class AssignIncident extends UseCase<
  IncidentStep & { readonly ownerId?: string },
  Incident,
  IncidentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.assign-incident',
    rule: { kind: 'permissions', allOf: [INCIDENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: IncidentStep & { readonly ownerId?: string }) {
    return step(this.deps, context, input, (incident, admin) => {
      const owner = input.ownerId ?? admin;
      const next = assign(incident, owner, this.deps.clock.now());
      return {
        incident: next,
        activity:
          incident.status === 'open'
            ? activity('investigating', null, { owner })
            : activity('owner-changed', null, { owner }),
      };
    });
  }
}

/** Adds a note to the timeline. Rule `permissions [incidents.incident.manage]`. */
export class AddIncidentNote extends UseCase<
  IncidentStep & { readonly note: string },
  Incident,
  IncidentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.add-note',
    rule: { kind: 'permissions', allOf: [INCIDENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: IncidentStep & { readonly note: string }) {
    return step(this.deps, context, input, (incident) => {
      if (incident.status === 'closed') {
        throw new IncidentsDomainError('incident.wrong-status', 'A closed incident takes no note');
      }
      const note = textOf(input.note, MAX_TEXT, 'note');
      return {
        incident: { ...incident, updatedAt: this.deps.clock.now(), version: incident.version + 1 },
        activity: activity('note', note),
      };
    });
  }
}

export interface AddEvidenceInput extends IncidentStep {
  readonly kind: EvidenceKind;
  readonly reference?: string;
  readonly note?: string;
}

/**
 * Adds evidence (a note of what was seen, an https link the admin was given), at most
 * {@link MAX_EVIDENCE} items. Rule `permissions [incidents.incident.manage]`.
 */
export class AddIncidentEvidence extends UseCase<AddEvidenceInput, Incident, IncidentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.add-evidence',
    rule: { kind: 'permissions', allOf: [INCIDENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AddEvidenceInput) {
    const { market } = context;
    return step(this.deps, context, input, async (incident, admin) => {
      if (incident.status === 'closed') {
        throw new IncidentsDomainError(
          'incident.wrong-status',
          'A closed incident takes no evidence',
        );
      }
      if ((await this.deps.incidents.evidenceOf(market, incident.id)).length >= MAX_EVIDENCE) {
        throw new IncidentsDomainError('incident.too-much-evidence', 'An incident holds 50 items');
      }
      const now = this.deps.clock.now();
      const item = evidenceOf({
        id: this.deps.ids.next<'IncidentEvidence'>(),
        kind: input.kind,
        ...(input.reference === undefined ? {} : { reference: input.reference }),
        ...(input.note === undefined ? {} : { note: input.note }),
        addedBy: admin,
        now,
      });
      return {
        incident: { ...incident, updatedAt: now, version: incident.version + 1 },
        activity: activity('evidence-added', null, { kind: item.kind }),
        evidence: [item],
      };
    });
  }
}

/** Resolves without a credit. Rule `permissions [incidents.incident.manage]`. */
export class ResolveIncident extends UseCase<
  IncidentStep & { readonly note: string },
  Incident,
  IncidentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.resolve-incident',
    rule: { kind: 'permissions', allOf: [INCIDENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: IncidentStep & { readonly note: string }) {
    return step(this.deps, context, input, (incident, admin, rules) => {
      const next = resolve(
        incident,
        { by: admin, note: input.note, remainingOnDelivery: 0n, now: this.deps.clock.now() },
        rules,
      );
      return {
        incident: next,
        activity: activity('resolved', next.resolutionNote, { resolution: 'no-credit' }),
        audit: resolvedAudit(next),
        events: [incidentResolvedEvent(next)],
      };
    });
  }
}

export interface CreditIncidentInput extends IncidentStep {
  readonly note: string;
  /** Minor units of the Market's currency. */
  readonly amount: bigint;
}

/**
 * Resolves with a credit to the merchant, at most the Market's cap and what billing can still
 * credit on the delivery. At or below the Market's threshold the credit is approved at once (the
 * incident resolves and `incidents.credit-approved` goes to billing); above it the credit waits
 * for a second admin. One credit per delivery. Rule `permissions [incidents.credit.propose]`.
 */
export class CreditIncident extends UseCase<CreditIncidentInput, Incident, IncidentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.credit-incident',
    rule: { kind: 'permissions', allOf: [CREDIT_PROPOSE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: CreditIncidentInput) {
    const { market } = context;
    // Billing's room is read before the unit (another module's read); billing caps the line
    // again when it books it, so a credit never exceeds what was billed.
    let remaining = 0n;
    const facts = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.incidents.findById(market, input.incidentId)),
      { readOnly: true },
    );
    const deliveryId = facts.ok ? facts.value?.delivery?.deliveryId : undefined;
    if (deliveryId !== undefined)
      remaining = await this.deps.creditRoom.remainingOn(context, deliveryId);
    return step(
      this.deps,
      context,
      input,
      (incident, admin, rules) => {
        const next = resolve(
          incident,
          {
            by: admin,
            note: input.note,
            credit: { id: this.deps.ids.next<'IncidentCredit'>(), amount: input.amount },
            remainingOnDelivery: remaining,
            now: this.deps.clock.now(),
          },
          rules,
        );
        const credit = next.credit!;
        const approved = credit.status === 'approved';
        return {
          incident: next,
          activity: activity(approved ? 'resolved' : 'credit-proposed', next.resolutionNote, {
            amount: credit.amount.toString(),
            currency: credit.currency,
            status: credit.status,
          }),
          audit: resolvedAudit(next),
          events: approved ? [incidentResolvedEvent(next), creditApprovedEvent(next, credit)] : [],
        };
      },
      async (incident) =>
        incident.delivery !== null &&
        (await this.deps.incidents.creditHeld(market, incident.delivery.deliveryId, incident.id))
          ? CREDIT_HELD
          : undefined,
    );
  }
}

/**
 * A second admin approves or refuses a credit that waits: approval resolves the incident and
 * sends the credit to billing. The proposer cannot decide. Rule `permissions
 * [incidents.credit.approve]` (protected).
 */
export class DecideIncidentCredit extends UseCase<
  IncidentStep & { readonly approve: boolean; readonly note?: string },
  Incident,
  IncidentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.decide-credit',
    rule: { kind: 'permissions', allOf: [CREDIT_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: IncidentStep & { readonly approve: boolean; readonly note?: string },
  ) {
    return step(this.deps, context, input, (incident, admin) => {
      const note = input.note?.trim() ? textOf(input.note, MAX_TEXT, 'note') : null;
      const next = decideCredit(incident, {
        by: admin,
        approve: input.approve,
        now: this.deps.clock.now(),
      });
      const credit = next.credit!;
      return {
        incident: next,
        activity: activity(input.approve ? 'credit-approved' : 'credit-rejected', note, {
          amount: credit.amount.toString(),
          currency: credit.currency,
        }),
        audit: creditDecidedAudit.entry(next.id, {
          after: {
            creditStatus: credit.status,
            credit: money(credit.amount, credit.currency),
            proposedBy: credit.proposedBy as Id,
            version: next.version,
          },
        }),
        events: input.approve
          ? [incidentResolvedEvent(next), creditApprovedEvent(next, credit)]
          : [],
      };
    });
  }
}

/** Closes a resolved incident. Rule `permissions [incidents.incident.manage]`. */
export class CloseIncident extends UseCase<IncidentStep, Incident, IncidentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.close-incident',
    rule: { kind: 'permissions', allOf: [INCIDENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: IncidentStep) {
    return step(this.deps, context, input, (incident, admin) => {
      const next = close(incident, admin, this.deps.clock.now());
      return {
        incident: next,
        activity: activity('closed'),
        audit: statusAudit(next),
        events: [incidentClosedEvent(next)],
      };
    });
  }
}

/**
 * Takes a resolved incident back under investigation (never one that credited the merchant).
 * Rule `permissions [incidents.incident.manage]`.
 */
export class ReopenIncident extends UseCase<
  IncidentStep & { readonly note: string },
  Incident,
  IncidentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.reopen-incident',
    rule: { kind: 'permissions', allOf: [INCIDENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: IncidentStep & { readonly note: string }) {
    return step(this.deps, context, input, (incident) => {
      const note = textOf(input.note, MAX_TEXT, 'note');
      const next = reopen(incident, this.deps.clock.now());
      return { incident: next, activity: activity('reopened', note), audit: statusAudit(next) };
    });
  }
}

export interface AdjustCourierInput extends IncidentStep {
  /** Signed minor units: positive pays the courier, negative recovers from them. */
  readonly amount: bigint;
  readonly note: string;
}

/**
 * An admin adjusts the courier's balance for an incident (Fair Work: only ever by a person,
 * never automatic): payouts records it under its own protected key (`payouts.adjustment.record`,
 * checked by payouts) with the incident as its idempotency key, then the incident records the
 * entry. Once per incident. Rule `permissions [incidents.incident.manage]`.
 */
export class AdjustIncidentCourier extends UseCase<AdjustCourierInput, Incident, IncidentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incidents.adjust-courier',
    rule: { kind: 'permissions', allOf: [INCIDENT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncidentsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AdjustCourierInput,
  ): Promise<Result<Incident, IncidentsFailure>> {
    const { market } = context;
    const { rules } = this.deps.settings.get(market.marketId);
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.incidents.findById(market, input.incidentId)),
      { readOnly: true },
    );
    const current = read.ok ? read.value : undefined;
    if (current === undefined) return err(INCIDENT_NOT_FOUND);
    if (current.version !== input.expectedVersion) return err(CONFLICT);
    const checked = await refusingBrokenRules(() => {
      textOf(input.note, MAX_TEXT, 'note');
      checkAdjustment(current, input.amount, rules);
      if (current.status !== 'investigating' && current.status !== 'resolved') {
        throw new IncidentsDomainError(
          'incident.wrong-status',
          'Only an active incident adjusts pay',
        );
      }
      return Promise.resolve(ok(undefined));
    });
    if (!checked.ok) return checked;
    const courierId = courierOf(current)!;
    // Payouts first, under the incident's key: a retry after a failure below records nothing new.
    const recorded = await this.deps.adjuster.adjust(context, {
      courierId,
      amount: money(input.amount, rules.currency),
      key: `incident:${current.id}`,
    });
    if (!recorded.ok) return err(recorded.error);
    return step(this.deps, context, input, (incident, admin) => {
      const at = this.deps.clock.now();
      const next = recordAdjustment(
        incident,
        { amount: input.amount, entryId: recorded.value.entryId, by: admin, at },
        rules,
      );
      const size = input.amount < 0n ? -input.amount : input.amount;
      return {
        incident: next,
        activity: activity('courier-adjusted', textOf(input.note, MAX_TEXT, 'note'), {
          amount: input.amount.toString(),
          currency: rules.currency,
        }),
        audit: courierAdjustedAudit.entry(next.id, {
          after: {
            courierId: courierId as Id,
            amount: money(size, rules.currency),
            recovery: input.amount < 0n,
            entryId: recorded.value.entryId as Id,
            version: next.version,
          },
        }),
      };
    });
  }
}

function resolvedAudit(incident: Incident): AuditEntry {
  const credit = incident.credit;
  return incidentResolvedAudit.entry(incident.id, {
    after: {
      type: incident.type,
      status: incident.status,
      resolution: incident.resolution,
      creditStatus: credit?.status ?? null,
      credit: credit === null ? null : money(credit.amount, credit.currency),
      version: incident.version,
    },
  });
}

function statusAudit(incident: Incident): AuditEntry {
  return incidentStatusAudit.entry(incident.id, {
    after: { status: incident.status, version: incident.version },
  });
}
