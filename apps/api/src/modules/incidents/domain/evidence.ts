import type { Temporal } from '@mondapac-drive/shared-kernel';
import { IncidentsDomainError } from './errors';
import { DELIVERY_OPTIONAL_TYPES, textOf, type IncidentType } from './incident';

// The evidence of an incident and its timeline (handoff 92), both append-only. Evidence points
// at what Drive already keeps about the delivery (its proof photos, temperature log, GPS trail,
// the chat of handoff 90) or holds an admin's note of what was seen; nothing personal is copied.

export const EVIDENCE_KINDS = [
  'proof-photo',
  'temperature-log',
  'gps-trail',
  'chat',
  'photo',
  'document',
  'note',
] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/** The longest reference and evidence note, in characters. */
export const MAX_REFERENCE = 300;
export const MAX_EVIDENCE_NOTE = 500;
/** Most evidence items one incident holds. */
export const MAX_EVIDENCE = 50;

export interface Evidence {
  readonly id: string;
  readonly kind: EvidenceKind;
  /** A delivery id for what Drive keeps, or an https link the admin was given. */
  readonly reference: string | null;
  readonly note: string | null;
  readonly addedBy: string;
  readonly addedAt: Temporal.Instant;
}

const HTTPS = /^https:\/\/[^\s<>"']{1,290}$/u;

/** An admin's evidence: a note, an https link, or both. */
export function evidenceOf(input: {
  readonly id: string;
  readonly kind: EvidenceKind;
  readonly reference?: string;
  readonly note?: string;
  readonly addedBy: string;
  readonly now: Temporal.Instant;
}): Evidence {
  const reference = input.reference?.trim() || null;
  const note = input.note?.trim() ? textOf(input.note, MAX_EVIDENCE_NOTE, 'note') : null;
  if (reference !== null && (reference.length > MAX_REFERENCE || !HTTPS.test(reference))) {
    throw new IncidentsDomainError('validation.failed', 'reference must be an https link');
  }
  if (reference === null && note === null) {
    throw new IncidentsDomainError('validation.failed', 'evidence holds a note or a link');
  }
  return {
    id: input.id,
    kind: input.kind,
    reference,
    note,
    addedBy: input.addedBy,
    addedAt: input.now,
  };
}

/** What the delivery already holds that bears on an incident of this type. */
export function deliveryEvidenceFor(type: IncidentType): readonly EvidenceKind[] {
  switch (type) {
    case 'damaged':
    case 'missing-item':
    case 'not-received':
      return ['proof-photo', 'gps-trail'];
    case 'late':
      return ['gps-trail'];
    case 'cold-chain-breach':
      return ['temperature-log', 'gps-trail'];
    case 'courier-conduct':
    case 'recipient-conduct':
      return ['chat', 'gps-trail'];
    default:
      return DELIVERY_OPTIONAL_TYPES.has(type) ? ['gps-trail'] : [];
  }
}

/** The steps of an incident's timeline. */
export const ACTIVITY_KINDS = [
  'reported',
  'investigating',
  'owner-changed',
  'note',
  'evidence-added',
  'resolved',
  'credit-proposed',
  'credit-approved',
  'credit-rejected',
  'courier-adjusted',
  'reopened',
  'closed',
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export interface Activity {
  readonly id: string;
  readonly kind: ActivityKind;
  readonly actor: string;
  readonly note: string | null;
  /** Codes and amounts (minor units as text), never personal data. */
  readonly data: Readonly<Record<string, string | number | boolean>> | null;
  readonly occurredAt: Temporal.Instant;
}
