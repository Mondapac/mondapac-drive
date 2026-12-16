import type { Id, MarketId, Temporal } from '@mondapac-drive/shared-kernel';
import type { CourierStatus, EmploymentType } from './courier-status';
import type { CourierDocument } from './documents';
import type { ShiftState } from './shift';
import type { Vehicle } from './vehicle';

/** Why an operator forced a courier's shift to offline (codes, never free text). */
export const FORCE_OFFLINE_REASONS = [
  'shift-ended',
  'vehicle-problem',
  'document-expired',
  'conduct',
  'other',
] as const;
export type ForceOfflineReason = (typeof FORCE_OFFLINE_REASONS)[number];

/** The mark of a forced offline, until the courier next goes online. */
export interface ForcedOffline {
  readonly reason: ForceOfflineReason;
  readonly at: Temporal.Instant;
}

/**
 * A courier of one Market: their standing, shift, vehicles and documents. `actorId` is the
 * identity account the courier signs in with, referenced by id only.
 */
export interface CourierState {
  readonly id: Id<'Courier'>;
  readonly marketId: MarketId;
  readonly actorId: string;
  readonly employmentType: EmploymentType;
  readonly status: CourierStatus;
  readonly serviceAreaCode: string;
  readonly coldChainCapable: boolean;
  /**
   * Registered for the Market's sales tax (GST in AU), as an operator recorded it from the
   * courier's business registration. Payouts adds the tax to a registered contractor's earnings.
   */
  readonly taxRegistered: boolean;
  readonly shift: ShiftState;
  /**
   * When the courier last went online from offline or from a delivery: how long they have waited
   * for work. Absent until their first shift.
   */
  readonly idleSince?: Temporal.Instant;
  /** Set when an operator forced the shift offline; cleared when the courier next goes online. */
  readonly forcedOffline?: ForcedOffline;
  /**
   * The delivery the courier is on now, from delivery's events (`CourierJob`). Read with the
   * courier, never written with it: fleet's subscriber keeps it.
   */
  readonly activeDeliveryId?: Id<'Delivery'>;
  /**
   * Every delivery the courier carries now, the active one first (handoff 82: a courier may
   * carry two on-demand jobs from one pickup, or take the next while finishing). Absent: none.
   */
  readonly openDeliveryIds?: readonly Id<'Delivery'>[];
  readonly vehicles: readonly Vehicle[];
  readonly documents: readonly CourierDocument[];
  readonly createdAt: Temporal.Instant;
  /** 1 when registered; every change adds one. */
  readonly version: number;
}
