/**
 * The HTTP contract of package 66 (one courier profile, live roster and shift plans), fixed so
 * the API, the panel and the courier app build in parallel. Wire shapes only: every id is a
 * string, every instant an ISO-8601 UTC string, every date `YYYY-MM-DD` and every clock time
 * `HH:MM` in the Market's time zone (config `timezone`).
 *
 * Populations: `/fleet/admin/*` the admin cookie session (`x-csrf-token` on unsafe methods);
 * `/fleet/courier/*` the courier bearer session. Errors are the platform's
 * `{ code, message?, details? }`; every route may also answer 400 validation.failed,
 * 403 access.denied without its key, 404 fleet.courier.not-found for an unknown courier id and
 * 409 conflict.stale (changed meanwhile: read and retry). Every admin read is `no-store`.
 *
 * Couriers are named by their fleet id (`courierId`) in `/fleet/admin` paths, as today; bodies
 * also carry `accountId` (the identity account id) where the panel needs names or links.
 */

// ---------------------------------------------------------------------------------------------
// Permission keys (platform scope). Seeds: dispatcher gets both; operator neither.

/** Plan employed couriers' shifts: set, remove, copy a week and publish it. */
export const SHIFT_PLAN_MANAGE_KEY = 'fleet.shift-plan.manage';
/** Send a courier a message (push to the courier app). */
export const COURIER_MESSAGE_KEY = 'fleet.courier.message';
// Reads (roster, performance, shift plans) need `fleet.courier.view`; force offline needs
// `fleet.courier.decide`.

// ---------------------------------------------------------------------------------------------
// Roster: the existing `GET /fleet/admin/couriers` gains two optional filters.
//
// `GET /fleet/admin/couriers?status&serviceArea&presence&after&limit`
//   - `serviceArea`: a service area code of the Market (unknown code: empty page).
//   - `presence`: `online` (shift online, paused or on_delivery), `busy` (an open job:
//     `activeDeliveryId` set), `idle` (shift online and no open job), `offline`.
//   Rows (`AdminCourierSummary`, unchanged otherwise) gain `idleSince` (ISO or null) and
//   `employmentType` is already there. Last ping age is the panel's join with tracking's
//   `GET /tracking/admin/couriers/nearest` (key `tracking.map.view`); fleet stores no position.

export type RosterPresence = 'online' | 'busy' | 'idle' | 'offline';

// ---------------------------------------------------------------------------------------------
// Performance

/**
 * `GET /fleet/admin/couriers/:courierId/performance?days=7|30` (fleet.courier.view) 200.
 * From fleet's read model of delivery and dispatch events (kept 90 days). A rate is null when
 * there is nothing to divide by.
 */
export interface CourierPerformance {
  readonly days: 7 | 30;
  /** The window: [from, to), `to` is now. */
  readonly from: string;
  readonly to: string;
  readonly offers: {
    readonly sent: number;
    readonly accepted: number;
    readonly declined: number;
    readonly expired: number;
  };
  /** accepted / (accepted + declined + expired), 0..1. Withdrawn offers do not count. */
  readonly acceptanceRate: number | null;
  readonly deliveries: {
    /** Delivered by this courier in the window (by delivered time). */
    readonly delivered: number;
    /** Marked failed at the door by this courier in the window. */
    readonly failed: number;
    /** Delivered ones that had a promised window end (scheduled deliveries). */
    readonly withPromise: number;
    /** Of those, delivered at or before the window end. */
    readonly onTime: number;
  };
  /** onTime / withPromise, 0..1. */
  readonly onTimeRate: number | null;
  /** Mean seconds from the courier's assignment to picked-up. */
  readonly avgPickupSeconds: number | null;
  /** Mean seconds from picked-up to delivered. */
  readonly avgDropSeconds: number | null;
}

// ---------------------------------------------------------------------------------------------
// Actions on one courier

export const FORCE_OFFLINE_REASONS = [
  'shift-ended',
  'vehicle-problem',
  'document-expired',
  'conduct',
  'other',
] as const;
export type ForceOfflineReason = (typeof FORCE_OFFLINE_REASONS)[number];

/**
 * `POST /fleet/admin/couriers/:courierId/force-offline` {reason} (fleet.courier.decide) 200 with
 * the admin courier body (as approve/suspend answer). Audited. A courier already offline: 200,
 * nothing changes. Errors: 409 fleet.shift.active-delivery (carrying a delivery: unassign first),
 * 409 fleet.courier.not-active. The courier's `GET /fleet/courier/me` then answers
 * `forcedOffline: {reason, at}` until they next go online.
 */
export interface ForceOfflineBody {
  readonly reason: ForceOfflineReason;
}

/** In `GET /fleet/courier/me` and `PUT /fleet/courier/me/shift` (null when not forced). */
export interface ForcedOffline {
  readonly reason: ForceOfflineReason;
  readonly at: string;
}

/**
 * `POST /fleet/admin/couriers/:courierId/messages` {text} (fleet.courier.message) 201
 * {@link SentCourierMessage}. `text` 1..500 characters after trim, no control characters.
 * Audited (message id only, never the text). The courier gets a push "New message from
 * dispatch" (message id only) and reads the text with `GET /fleet/courier/me/messages`.
 * Messages are kept 30 days. Errors: 409 fleet.courier.not-active (applicant, offboarded).
 */
export interface CourierMessageBody {
  readonly text: string;
}
export interface SentCourierMessage {
  readonly messageId: string;
  readonly sentAt: string;
}

/**
 * `GET /fleet/admin/couriers/:courierId/messages` (fleet.courier.message) 200: the last 50, newest
 * first. `GET /fleet/courier/me/messages` (courier) 200: the same shape, own messages only.
 */
export interface CourierMessageList {
  readonly items: readonly {
    readonly id: string;
    readonly text: string;
    readonly sentAt: string;
  }[];
}

// ---------------------------------------------------------------------------------------------
// Shift plans (employed couriers only; contractors keep choosing their own hours)

/** A planned shift. One per courier per day; it starts and ends on that day (end <= 24:00). */
export interface PlannedShift {
  readonly id: string;
  readonly courierId: string;
  readonly accountId: string;
  readonly date: string;
  /** `HH:MM`, a multiple of 15 minutes. */
  readonly start: string;
  /** 60..720, a multiple of 15. */
  readonly minutes: number;
  readonly serviceAreaCode: string;
  /** One of the courier's active vehicles, or null (any of them). */
  readonly vehicleId: string | null;
}

/**
 * `GET /fleet/admin/shift-plans?week=YYYY-MM-DD&serviceArea=` (fleet.courier.view) 200.
 * `week` is a Monday (default: this week's Monday in the Market's zone); 400
 * fleet.shift-plan.week-invalid otherwise. `serviceArea` narrows shifts, couriers and planned
 * coverage (expected demand stays Market-wide: bookings carry no area).
 */
export interface ShiftPlanWeek {
  readonly week: string;
  readonly timeZone: string;
  /** The 7 dates, Monday first. */
  readonly days: readonly string[];
  /** The last publish of the week, or null. */
  readonly publishedAt: string | null;
  /** A shift was set or removed after the last publish (or the week was never published). */
  readonly changedSincePublish: boolean;
  /** Whether the week has ended (read-only then: edits answer 409 fleet.shift-plan.past). */
  readonly past: boolean;
  readonly shifts: readonly PlannedShift[];
  /** The active employed couriers (in the area when filtered), with their active vehicles. */
  readonly couriers: readonly {
    readonly courierId: string;
    readonly accountId: string;
    readonly serviceAreaCode: string;
    readonly vehicles: readonly {
      readonly id: string;
      readonly type: string;
      readonly plate: string | null;
      readonly coldBox: string;
    }[];
  }[];
  /**
   * Per day and hour 0..23: couriers planned on shift for any part of the hour, and the expected
   * deliveries booked in that hour (mean of the same weekday and hour over the 4 weeks before
   * `week`, one decimal).
   */
  readonly coverage: readonly {
    readonly date: string;
    readonly hours: readonly {
      readonly hour: number;
      readonly planned: number;
      readonly expected: number;
    }[];
  }[];
}

/**
 * `PUT /fleet/admin/shift-plans/shifts` (fleet.shift-plan.manage) 200 {@link PlannedShift}:
 * sets the courier's shift of that day (creates or replaces). Errors: 409
 * fleet.shift-plan.not-employed (contractor), fleet.courier.not-active, fleet.shift-plan.past
 * (the date is before today), 400 fleet.shift-plan.time-invalid, fleet.shift-plan.date-invalid
 * (more than 56 days ahead; copy's `to` too), fleet.service-area.unknown,
 * 404 fleet.vehicle.not-found (not the courier's active vehicle).
 */
export interface SetShiftBody {
  readonly courierId: string;
  readonly date: string;
  readonly start: string;
  readonly minutes: number;
  readonly serviceAreaCode: string;
  readonly vehicleId?: string | null;
}

/**
 * `POST /fleet/admin/shift-plans/shifts/:shiftId/remove` (fleet.shift-plan.manage) 204.
 * 404 fleet.shift-plan.shift-not-found; 409 fleet.shift-plan.past.
 */

/**
 * `POST /fleet/admin/shift-plans/copy` {from, to} (fleet.shift-plan.manage) 200
 * {copied, skipped}: copies week `from`'s shifts to week `to` (both Mondays, `to` not past) for
 * courier-days still empty in `to`; skips couriers no longer active employees, past days, and
 * drops a vehicle no longer active (vehicleId null).
 */
export interface CopyWeekBody {
  readonly from: string;
  readonly to: string;
}
export interface CopyWeekResult {
  readonly copied: number;
  readonly skipped: number;
}

/**
 * `POST /fleet/admin/shift-plans/publish` {week} (fleet.shift-plan.manage) 200
 * {week, publishedAt, couriers}: the week's shifts as they are now become what couriers see.
 * `couriers` is how many have a shift that week. Audited. 409 fleet.shift-plan.past.
 */
export interface PublishWeekBody {
  readonly week: string;
}
export interface PublishedWeek {
  readonly week: string;
  readonly publishedAt: string;
  readonly couriers: number;
}

/**
 * `GET /fleet/courier/me/shift-plan` (courier) 200: this week and next, as last published
 * (a week never published has `publishedAt` null and no shifts). Contractors get two empty weeks.
 */
export interface CourierShiftPlan {
  readonly timeZone: string;
  readonly weeks: readonly {
    readonly week: string;
    readonly publishedAt: string | null;
    readonly shifts: readonly {
      readonly date: string;
      readonly start: string;
      readonly minutes: number;
      readonly serviceAreaCode: string;
      readonly vehicleId: string | null;
    }[];
  }[];
}
