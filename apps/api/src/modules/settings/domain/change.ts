import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { SettingsDomainError } from './errors';

// A change of one group of Market settings (package 69): versioned, from an instant on, by a
// named admin. The JSON files stay the defaults; a change replaces the values of one section
// until the next change of that section starts, and a change without values puts the section
// back to the defaults. Changes are never edited or deleted: a mistake is fixed by a newer one.

/** The groups the panel edits, one page each (platform `SETTING_SECTIONS`, a spec keeps them equal). */
export const SETTING_SECTIONS = [
  'rate-card',
  'dispatch-rules',
  'service-level',
  'scheduling',
  'operating-hours',
  'recipient-texts',
  'service-areas',
  'planner',
  'courier-pay',
  'courier-rules',
  'surcharges',
  'weather',
  'sign-in',
  'smart-dispatch',
  'dispatch-pay-boost',
  'cold-chain-dispatch',
  'ai',
  'incidents',
  'eta-watch',
  'seller-sla',
  'scanning',
  'places',
  'forecasting',
  'quote-terms',
  'integrity',
  'payouts-instant',
  'communications',
  'merchant-api',
  'safety',
] as const;
export type SettingSection = (typeof SETTING_SECTIONS)[number];

/**
 * Who may change a section: pricing (merchant prices, two admins), dispatch (the dispatch
 * rules) or operations (service levels, hours, recipient texts, service areas).
 */
export const SETTING_CATEGORIES = ['pricing', 'dispatch', 'operations'] as const;
export type SettingCategory = (typeof SETTING_CATEGORIES)[number];

export function categoryOf(section: SettingSection): SettingCategory {
  if (
    section === 'rate-card' ||
    section === 'courier-pay' ||
    section === 'surcharges' ||
    section === 'dispatch-pay-boost' ||
    section === 'payouts-instant'
  ) {
    return 'pricing';
  }
  // The bad-weather switch is the dispatcher's (owner decision 2026-12-16): one person turns it
  // on in a storm, audited; its share stays a price (surcharges).
  // Smart dispatch's switches and weights: one admin, audited (owner decision, handoff 80).
  // The cold-chain limit of smart dispatch is the dispatcher's too, with a second admin's
  // approval (Hassan L4, package 81).
  if (
    section === 'dispatch-rules' ||
    section === 'planner' ||
    section === 'weather' ||
    section === 'smart-dispatch' ||
    section === 'eta-watch' ||
    section === 'cold-chain-dispatch' ||
    // Demand forecast and open shifts (handoff 100): planning, one admin, audited.
    section === 'forecasting'
  ) {
    return 'dispatch';
  }
  // Sign-in (admin session times) is the Platform Administrator's operations key, and a second
  // admin approves it. The AI settings (handoff 84) are the operations key too: a senior admin,
  // audited, one admin so the emergency stop works at once. The integrity signals (handoff 99)
  // are the operations key as well: one admin, audited; no signal ever acts on a courier alone.
  return 'operations';
}

/**
 * A change that waits for a second admin: the rate card (what merchants pay), the courier pay
 * rules (what couriers earn; owner decision 2026-12-13), the courier rules (vehicle types and
 * required documents: a change can relax courier vetting) and the texts sent
 * to recipients under Drive's sender name (a phishing text must not go out on one admin's word),
 * the dispatch pay boost (what couriers earn; owner decision 9, handoff 80) and the cold-chain
 * limit of smart dispatch (food safety: one admin must not loosen it alone; Hassan L4, package
 * 81, the owner to confirm; one admin again is this flag alone, the database does not repeat it).
 * Every other change applies as proposed.
 */
export function needsApproval(section: SettingSection): boolean {
  return (
    section === 'rate-card' ||
    section === 'courier-pay' ||
    section === 'courier-rules' ||
    section === 'recipient-texts' ||
    section === 'surcharges' ||
    section === 'sign-in' ||
    section === 'dispatch-pay-boost' ||
    section === 'cold-chain-dispatch' ||
    // Incidents (handoff 92): the credit limits and approval threshold move money.
    section === 'incidents' ||
    // Automatic arrival starts the merchant's waiting fee (package 94, owner rule 3).
    section === 'places' ||
    section === 'payouts-instant'
  );
}

export const CHANGE_STATUSES = ['pending', 'approved', 'rejected', 'withdrawn'] as const;
export type ChangeStatus = (typeof CHANGE_STATUSES)[number];

export type SettingValues = Readonly<Record<string, unknown>>;

export interface SettingChange {
  readonly id: Id<'SettingChange'>;
  readonly section: SettingSection;
  /** Leaf path to value; null puts the section back to the file's defaults. */
  readonly values: SettingValues | null;
  /** When it applies; an approval later than this moves it to the approval. */
  readonly effectiveFrom: Temporal.Instant;
  readonly status: ChangeStatus;
  readonly note: string | null;
  readonly proposedBy: string;
  readonly proposedAt: Temporal.Instant;
  /** The approving or rejecting admin, the proposer of a change without approval, or the one who withdrew it. */
  readonly decidedBy: string | null;
  readonly decidedAt: Temporal.Instant | null;
  readonly decisionNote: string | null;
  readonly version: number;
}

/** Farthest ahead a change may be set to start. */
export const MAX_DAYS_AHEAD = 366;
/** Longest note, in characters. */
export const MAX_NOTE = 200;
/** Most leaves one change may carry. */
export const MAX_VALUES = 64;

export function isSection(value: unknown): value is SettingSection {
  return (SETTING_SECTIONS as readonly unknown[]).includes(value);
}

/** A note as given: trimmed, empty is none, at most {@link MAX_NOTE} characters, one line. */
export function noteOf(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string')
    throw new SettingsDomainError('validation.failed', 'note must be text');
  const note = value.trim();
  if (note === '') return null;
  if ([...note].length > MAX_NOTE || /[\p{Cc}\p{Cf}]/u.test(note)) {
    throw new SettingsDomainError(
      'validation.failed',
      `note must be one line of at most ${MAX_NOTE} characters`,
    );
  }
  return note;
}

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u;

/**
 * When a change starts: absent or null, now; an instant with an offset; or a local
 * `YYYY-MM-DDTHH:MM` in the Market's zone. Not in the past (a minute's grace for a form
 * that took time) and at most {@link MAX_DAYS_AHEAD} days ahead; anything earlier than now is
 * now, so a change never reaches back.
 */
export function effectiveFromOf(
  value: unknown,
  now: Temporal.Instant,
  timeZone: string,
): Temporal.Instant {
  if (value === undefined || value === null || value === '') return now;
  if (typeof value !== 'string') {
    throw new SettingsDomainError('validation.failed', 'effectiveFrom must be a time');
  }
  let instant: Temporal.Instant;
  try {
    instant = LOCAL.test(value)
      ? Temporal.PlainDateTime.from(value).toZonedDateTime(timeZone).toInstant()
      : Temporal.Instant.from(value);
  } catch {
    throw new SettingsDomainError('validation.failed', 'effectiveFrom must be a time');
  }
  if (Temporal.Instant.compare(instant, now.subtract({ minutes: 1 })) < 0) {
    throw new SettingsDomainError('settings.effective-in-past', 'effectiveFrom is in the past');
  }
  if (Temporal.Instant.compare(instant, now.add({ hours: 24 * MAX_DAYS_AHEAD })) > 0) {
    throw new SettingsDomainError(
      'settings.effective-too-far',
      `effectiveFrom is more than ${MAX_DAYS_AHEAD} days ahead`,
    );
  }
  return Temporal.Instant.compare(instant, now) < 0 ? now : instant;
}

export interface ProposeInput {
  readonly id: Id<'SettingChange'>;
  readonly section: SettingSection;
  readonly values: SettingValues | null;
  readonly effectiveFrom: Temporal.Instant;
  readonly note: string | null;
  readonly by: string;
  readonly now: Temporal.Instant;
}

/** A new change: pending for pricing, else approved by its proposer at once. */
export function propose(input: ProposeInput): SettingChange {
  if (input.values !== null && Object.keys(input.values).length > MAX_VALUES) {
    throw new SettingsDomainError('validation.failed', `at most ${MAX_VALUES} values`);
  }
  const pending = needsApproval(input.section);
  return Object.freeze({
    id: input.id,
    section: input.section,
    values: input.values === null ? null : Object.freeze({ ...input.values }),
    effectiveFrom: input.effectiveFrom,
    status: pending ? 'pending' : 'approved',
    note: input.note,
    proposedBy: input.by,
    proposedAt: input.now,
    decidedBy: pending ? null : input.by,
    decidedAt: pending ? null : input.now,
    decisionNote: null,
    version: 1,
  });
}

function decided(
  change: SettingChange,
  status: ChangeStatus,
  by: string,
  now: Temporal.Instant,
  note: string | null,
  effectiveFrom: Temporal.Instant = change.effectiveFrom,
): SettingChange {
  return Object.freeze({
    ...change,
    status,
    effectiveFrom,
    decidedBy: by,
    decidedAt: now,
    decisionNote: note,
    version: change.version + 1,
  });
}

/**
 * A second admin approves a pending change (two-person rule): never its proposer. A change
 * whose start passed while it waited starts at the approval.
 */
export function approve(
  change: SettingChange,
  by: string,
  now: Temporal.Instant,
  note: string | null,
): SettingChange {
  if (change.status !== 'pending') {
    throw new SettingsDomainError('settings.change-state', 'Only a pending change can be approved');
  }
  if (!needsApproval(change.section)) {
    throw new SettingsDomainError('settings.change-state', 'This change needs no approval');
  }
  if (change.proposedBy === by) {
    throw new SettingsDomainError(
      'settings.same-admin',
      'A change is approved by an admin other than its proposer',
    );
  }
  const start =
    Temporal.Instant.compare(change.effectiveFrom, now) < 0 ? now : change.effectiveFrom;
  return decided(change, 'approved', by, now, note, start);
}

/** An approver turns a pending change down; it never applies. */
export function reject(
  change: SettingChange,
  by: string,
  now: Temporal.Instant,
  note: string | null,
): SettingChange {
  if (change.status !== 'pending') {
    throw new SettingsDomainError('settings.change-state', 'Only a pending change can be rejected');
  }
  if (change.proposedBy === by) {
    throw new SettingsDomainError(
      'settings.same-admin',
      'A change is rejected by an admin other than its proposer (the proposer withdraws it)',
    );
  }
  return decided(change, 'rejected', by, now, note);
}

/**
 * Takes back a change that has not started. A change that needs approval is withdrawn only while
 * pending, and only by its proposer (others reject it): once two admins approved it, undoing it
 * takes a new change that two admins approve too. Any other change may be withdrawn until it
 * starts. A change in force is replaced by a newer change, never withdrawn.
 */
export function withdraw(
  change: SettingChange,
  by: string,
  now: Temporal.Instant,
  note: string | null,
): SettingChange {
  if (needsApproval(change.section)) {
    if (change.status !== 'pending') {
      throw new SettingsDomainError(
        'settings.change-state',
        'An approved change is undone by a new change that a second admin approves',
      );
    }
    if (change.proposedBy !== by) {
      throw new SettingsDomainError(
        'settings.not-proposer',
        'Only the proposer withdraws a pending change; another admin rejects it',
      );
    }
    return decided(change, 'withdrawn', by, now, note);
  }
  const scheduled =
    change.status === 'approved' && Temporal.Instant.compare(change.effectiveFrom, now) > 0;
  if (change.status !== 'pending' && !scheduled) {
    throw new SettingsDomainError(
      'settings.change-state',
      'Only a pending change or one that has not started can be withdrawn',
    );
  }
  return decided(change, 'withdrawn', by, now, note);
}

/**
 * The approved changes of a section by start, then by id (UUIDv7: proposal order), so the last
 * one started is in force.
 */
export function byStart(changes: readonly SettingChange[]): SettingChange[] {
  return changes
    .filter((change) => change.status === 'approved')
    .sort(
      (a, b) =>
        Temporal.Instant.compare(a.effectiveFrom, b.effectiveFrom) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
}

/** The change in force now (null: the defaults) and the approved ones still to start. */
export function timeline(
  changes: readonly SettingChange[],
  now: Temporal.Instant,
): { readonly inForce: SettingChange | null; readonly scheduled: readonly SettingChange[] } {
  let inForce: SettingChange | null = null;
  const scheduled: SettingChange[] = [];
  for (const change of byStart(changes)) {
    if (Temporal.Instant.compare(change.effectiveFrom, now) <= 0) inForce = change;
    else scheduled.push(change);
  }
  return { inForce, scheduled };
}
