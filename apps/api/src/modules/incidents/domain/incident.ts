import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { IncidentsDomainError } from './errors';

// An incident (handoff 92): a problem with a delivery, or on the road, that an admin
// investigates to an outcome. Lifecycle open -> investigating -> resolved -> closed; a resolved
// incident may be reopened while it is not closed and holds no approved credit. The outcome is
// a credit to the merchant (above the Market's threshold it waits for a second admin), no
// credit, and, separately and only by an admin, an adjustment of the courier's balance (Fair
// Work: never automatic). What was reported never changes.

export const INCIDENT_TYPES = [
  'damaged',
  'missing-item',
  'not-received',
  'late',
  'cold-chain-breach',
  'courier-conduct',
  'recipient-conduct',
  'vehicle-accident',
  'safety',
] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];

/** Where a report came from. The panel always may; the others by the Market's settings. */
export const INCIDENT_SOURCES = ['panel', 'courier', 'merchant', 'tracking'] as const;
export type IncidentSource = (typeof INCIDENT_SOURCES)[number];

export const INCIDENT_STATUSES = ['open', 'investigating', 'resolved', 'closed'] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const RESOLUTIONS = ['credit', 'no-credit'] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

export const CREDIT_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type CreditStatus = (typeof CREDIT_STATUSES)[number];

/** Types that need no delivery: an accident or a safety event can happen between jobs. */
export const DELIVERY_OPTIONAL_TYPES: ReadonlySet<IncidentType> = new Set([
  'vehicle-accident',
  'safety',
]);

/** Types only the panel or the courier report (a merchant does not see the road). */
const ROAD_TYPES: ReadonlySet<IncidentType> = new Set([
  'vehicle-accident',
  'safety',
  'recipient-conduct',
]);

/** The longest summary, note or resolution text, in characters. */
export const MAX_TEXT = 1000;

/** The Market's incident rules in force (its `incidents` settings). */
export interface IncidentRules {
  readonly currency: string;
  readonly types: Readonly<
    Record<IncidentType, { readonly enabled: boolean; readonly slaHours: number }>
  >;
  readonly sources: Readonly<Record<Exclude<IncidentSource, 'panel'>, boolean>>;
  readonly creditMax: bigint;
  readonly creditApprovalThreshold: bigint;
  readonly adjustmentMax: bigint;
}

/** The delivery facts copied onto an incident when it is reported. */
export interface DeliveryFacts {
  readonly deliveryId: string;
  readonly number: number | null;
  readonly merchantId: string;
  readonly sellerName: string;
  readonly courierId: string | null;
}

export interface Credit {
  readonly id: string;
  readonly amount: bigint;
  readonly currency: string;
  readonly status: CreditStatus;
  readonly proposedBy: string;
  readonly decidedBy: string | null;
  readonly decidedAt: Temporal.Instant | null;
}

export interface CourierAdjustment {
  /** Signed minor units: positive pays the courier, negative recovers from them. */
  readonly amount: bigint;
  readonly entryId: string;
  readonly by: string;
  readonly at: Temporal.Instant;
}

export interface Incident {
  readonly id: Id<'Incident'>;
  readonly type: IncidentType;
  readonly source: IncidentSource;
  readonly status: IncidentStatus;
  readonly summary: string;
  readonly delivery: DeliveryFacts | null;
  readonly reportedBy: string;
  readonly reportedAt: Temporal.Instant;
  readonly idempotencyKey: string | null;
  readonly dueAt: Temporal.Instant;
  readonly ownerId: string | null;
  readonly resolution: Resolution | null;
  readonly resolutionNote: string | null;
  readonly resolvedBy: string | null;
  readonly resolvedAt: Temporal.Instant | null;
  readonly closedBy: string | null;
  readonly closedAt: Temporal.Instant | null;
  readonly credit: Credit | null;
  readonly adjustment: CourierAdjustment | null;
  readonly updatedAt: Temporal.Instant;
  readonly version: number;
}

export function isIncidentType(value: unknown): value is IncidentType {
  return (INCIDENT_TYPES as readonly unknown[]).includes(value);
}

/** One line of text as given: trimmed, 1..max characters, no control or format character but newlines. */
export function textOf(value: string, max: number, field: string): string {
  const text = value.trim();
  if (
    text === '' ||
    [...text].length > max ||
    /\p{Cf}/u.test(text) ||
    [...text].some((char) => {
      const code = char.codePointAt(0)!;
      return (code < 0x20 && code !== 0x0a) || code === 0x7f;
    })
  ) {
    throw new IncidentsDomainError(
      'validation.failed',
      `${field} must be 1 to ${max} characters of plain text`,
    );
  }
  return text;
}

export interface NewIncident {
  readonly id: Id<'Incident'>;
  readonly type: IncidentType;
  readonly source: IncidentSource;
  readonly summary: string;
  readonly delivery: DeliveryFacts | null;
  readonly reportedBy: string;
  readonly idempotencyKey: string | null;
  readonly now: Temporal.Instant;
}

/**
 * A new incident, open, due after its type's SLA hours. Refused when the type is off, the source
 * is off, the type needs a delivery and has none, or a merchant reports a road type.
 */
export function reportIncident(input: NewIncident, rules: IncidentRules): Incident {
  const type = rules.types[input.type];
  if (!type.enabled) {
    throw new IncidentsDomainError('incident.type-off', `Incidents of type ${input.type} are off`);
  }
  if (input.source !== 'panel' && !rules.sources[input.source]) {
    throw new IncidentsDomainError(
      'incident.source-off',
      `Reports from the ${input.source} are off in this Market`,
    );
  }
  if (input.delivery === null && !DELIVERY_OPTIONAL_TYPES.has(input.type)) {
    throw new IncidentsDomainError('incident.delivery-required', 'This type names a delivery');
  }
  if ((input.source === 'merchant' || input.source === 'tracking') && ROAD_TYPES.has(input.type)) {
    throw new IncidentsDomainError(
      'incident.type-not-allowed',
      `The ${input.source} cannot report ${input.type}`,
    );
  }
  return {
    id: input.id,
    type: input.type,
    source: input.source,
    status: 'open',
    summary: textOf(input.summary, MAX_TEXT, 'summary'),
    delivery: input.delivery,
    reportedBy: input.reportedBy,
    reportedAt: input.now,
    idempotencyKey: input.idempotencyKey,
    dueAt: input.now.add({ hours: type.slaHours }),
    ownerId: null,
    resolution: null,
    resolutionNote: null,
    resolvedBy: null,
    resolvedAt: null,
    closedBy: null,
    closedAt: null,
    credit: null,
    adjustment: null,
    updatedAt: input.now,
    version: 1,
  };
}

const step = (incident: Incident, now: Temporal.Instant, change: Partial<Incident>): Incident => ({
  ...incident,
  ...change,
  updatedAt: now,
  version: incident.version + 1,
});

function refuseFrom(incident: Incident, allowed: readonly IncidentStatus[], action: string): void {
  if (!allowed.includes(incident.status)) {
    throw new IncidentsDomainError(
      'incident.wrong-status',
      `An incident that is ${incident.status} cannot be ${action}`,
    );
  }
}

/** The courier the incident is about: the delivery's, or the courier who reported it. */
export function courierOf(incident: Incident): string | null {
  return (
    incident.delivery?.courierId ?? (incident.source === 'courier' ? incident.reportedBy : null)
  );
}

/** Whether the incident is past its due time and still not resolved. */
export function isOverdue(incident: Incident, now: Temporal.Instant): boolean {
  return (
    (incident.status === 'open' || incident.status === 'investigating') &&
    Temporal.Instant.compare(now, incident.dueAt) > 0
  );
}

/** An admin takes the incident (owner), and an open one moves to investigating. */
export function assign(incident: Incident, ownerId: string, now: Temporal.Instant): Incident {
  refuseFrom(incident, ['open', 'investigating'], 'assigned');
  return step(incident, now, { ownerId, status: 'investigating' });
}

/** Whether a credit waits for a second admin. */
export function creditPending(incident: Incident): boolean {
  return incident.credit?.status === 'pending';
}

/**
 * The most a credit of this incident may be: the Market's cap, and what billing can still credit
 * on the delivery (its billed fee less earlier credits). Zero when nothing can be credited.
 */
export function creditableOf(rules: IncidentRules, remainingOnDelivery: bigint): bigint {
  const max = rules.creditMax < remainingOnDelivery ? rules.creditMax : remainingOnDelivery;
  return max > 0n ? max : 0n;
}

export interface Resolve {
  readonly by: string;
  readonly note: string;
  /** A credit to the merchant, minor units of the Market's currency; absent: no credit. */
  readonly credit?: { readonly id: string; readonly amount: bigint };
  /** What billing can still credit on the delivery (see {@link creditableOf}). */
  readonly remainingOnDelivery: bigint;
  readonly now: Temporal.Instant;
}

/**
 * Resolves an incident under investigation. Without a credit it is resolved at once. A credit
 * needs a delivery, is above zero and at most {@link creditableOf}; at or below the Market's
 * threshold it is approved by the same admin and the incident is resolved, above it the credit
 * waits (pending) for a second admin and the incident stays under investigation.
 */
export function resolve(incident: Incident, input: Resolve, rules: IncidentRules): Incident {
  refuseFrom(incident, ['investigating'], 'resolved');
  if (creditPending(incident)) {
    throw new IncidentsDomainError('incident.credit-pending', 'A credit waits for approval');
  }
  const note = textOf(input.note, MAX_TEXT, 'note');
  if (input.credit === undefined) {
    return step(incident, input.now, {
      status: 'resolved',
      resolution: 'no-credit',
      resolutionNote: note,
      resolvedBy: input.by,
      resolvedAt: input.now,
    });
  }
  if (incident.delivery === null) {
    throw new IncidentsDomainError('incident.no-delivery', 'Only a delivery can be credited');
  }
  const { amount } = input.credit;
  const max = creditableOf(rules, input.remainingOnDelivery);
  if (amount <= 0n || amount > max) {
    throw new IncidentsDomainError(
      'incident.credit-out-of-range',
      `A credit is above zero and at most ${max.toString()}`,
    );
  }
  const approved = amount <= rules.creditApprovalThreshold;
  const credit: Credit = {
    id: input.credit.id,
    amount,
    currency: rules.currency,
    status: approved ? 'approved' : 'pending',
    proposedBy: input.by,
    decidedBy: approved ? input.by : null,
    decidedAt: approved ? input.now : null,
  };
  if (!approved) {
    return step(incident, input.now, { credit, resolutionNote: note });
  }
  return step(incident, input.now, {
    credit,
    status: 'resolved',
    resolution: 'credit',
    resolutionNote: note,
    resolvedBy: input.by,
    resolvedAt: input.now,
  });
}

/**
 * A second admin decides a pending credit: approval resolves the incident with the credit,
 * refusal leaves it under investigation (another outcome may follow). The proposer cannot decide.
 */
export function decideCredit(
  incident: Incident,
  decision: { readonly by: string; readonly approve: boolean; readonly now: Temporal.Instant },
): Incident {
  const credit = incident.credit;
  if (credit?.status !== 'pending') {
    throw new IncidentsDomainError('incident.no-pending-credit', 'No credit waits for approval');
  }
  if (credit.proposedBy === decision.by) {
    throw new IncidentsDomainError(
      'incident.same-admin',
      'A second admin approves or refuses a credit',
    );
  }
  const decided: Credit = {
    ...credit,
    status: decision.approve ? 'approved' : 'rejected',
    decidedBy: decision.by,
    decidedAt: decision.now,
  };
  if (!decision.approve) return step(incident, decision.now, { credit: decided });
  return step(incident, decision.now, {
    credit: decided,
    status: 'resolved',
    resolution: 'credit',
    resolvedBy: credit.proposedBy,
    resolvedAt: decision.now,
  });
}

/** A resolved incident back under investigation: never one that credited the merchant. */
export function reopen(incident: Incident, now: Temporal.Instant): Incident {
  refuseFrom(incident, ['resolved'], 'reopened');
  if (incident.credit?.status === 'approved') {
    throw new IncidentsDomainError(
      'incident.credited',
      'A credited incident is final: open a new incident',
    );
  }
  return step(incident, now, {
    status: 'investigating',
    resolution: null,
    resolutionNote: null,
    resolvedBy: null,
    resolvedAt: null,
  });
}

export function close(incident: Incident, by: string, now: Temporal.Instant): Incident {
  refuseFrom(incident, ['resolved'], 'closed');
  return step(incident, now, { status: 'closed', closedBy: by, closedAt: now });
}

/**
 * Records an admin's adjustment of the courier's balance (payouts recorded it as `entryId`).
 * Once per incident, for an incident naming a courier, not zero, at most the Market's limit
 * either way, before the incident is closed.
 */
export function recordAdjustment(
  incident: Incident,
  adjustment: CourierAdjustment,
  rules: IncidentRules,
): Incident {
  refuseFrom(incident, ['investigating', 'resolved'], 'adjusted');
  checkAdjustment(incident, adjustment.amount, rules);
  return step(incident, adjustment.at, { adjustment });
}

/** The rules of {@link recordAdjustment}, checked before payouts is asked to record it. */
export function checkAdjustment(incident: Incident, amount: bigint, rules: IncidentRules): void {
  if (incident.adjustment !== null) {
    throw new IncidentsDomainError('incident.already-adjusted', 'The courier was adjusted already');
  }
  if (courierOf(incident) === null) {
    throw new IncidentsDomainError('incident.no-courier', 'The incident names no courier');
  }
  const size = amount < 0n ? -amount : amount;
  if (amount === 0n || size > rules.adjustmentMax) {
    throw new IncidentsDomainError(
      'incident.adjustment-out-of-range',
      `An adjustment is not zero and at most ${rules.adjustmentMax.toString()} either way`,
    );
  }
}
