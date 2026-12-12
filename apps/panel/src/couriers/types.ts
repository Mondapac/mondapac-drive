// The wire shapes of package 66 (courier profile, live roster, shift plans), copied from the
// API's contract `apps/api/src/modules/fleet/contracts/http.ts` (the panel may not import
// apps/api). Keep in step with it. Ids are strings, instants ISO-8601 UTC, dates `YYYY-MM-DD`,
// clock times `HH:MM` in the Market's time zone.

export const SHIFT_PLAN_MANAGE_KEY = 'fleet.shift-plan.manage';
export const COURIER_MESSAGE_KEY = 'fleet.courier.message';

export const COURIER_KEYS = {
  view: 'fleet.courier.view',
  decide: 'fleet.courier.decide',
  message: COURIER_MESSAGE_KEY,
  shiftPlanManage: SHIFT_PLAN_MANAGE_KEY,
  accountView: 'identity.courier-account.view',
  accountInvite: 'identity.courier-account.invite',
  accountDisable: 'identity.courier-account.disable',
  mapView: 'tracking.map.view',
  deliveryView: 'delivery.delivery.view',
  ledgerView: 'payouts.ledger.view',
  lineSettle: 'payouts.line.settle',
} as const;

export type RosterPresence = 'online' | 'busy' | 'idle' | 'offline';

export interface CourierPerformance {
  readonly days: 7 | 30;
  readonly from: string;
  readonly to: string;
  readonly offers: {
    readonly sent: number;
    readonly accepted: number;
    readonly declined: number;
    readonly expired: number;
  };
  readonly acceptanceRate: number | null;
  readonly deliveries: {
    readonly delivered: number;
    readonly failed: number;
    readonly withPromise: number;
    readonly onTime: number;
  };
  readonly onTimeRate: number | null;
  readonly avgPickupSeconds: number | null;
  readonly avgDropSeconds: number | null;
}

export const FORCE_OFFLINE_REASONS = [
  'shift-ended',
  'vehicle-problem',
  'document-expired',
  'conduct',
  'other',
] as const;
export type ForceOfflineReason = (typeof FORCE_OFFLINE_REASONS)[number];

export const MESSAGE_MAX_LENGTH = 500;

export interface SentCourierMessage {
  readonly messageId: string;
  readonly sentAt: string;
}

export interface CourierMessageList {
  readonly items: readonly {
    readonly id: string;
    readonly text: string;
    readonly sentAt: string;
  }[];
}

export interface PlannedShift {
  readonly id: string;
  readonly courierId: string;
  readonly accountId: string;
  readonly date: string;
  readonly start: string;
  readonly minutes: number;
  readonly serviceAreaCode: string;
  readonly vehicleId: string | null;
}

export interface PlanVehicle {
  readonly id: string;
  readonly type: string;
  readonly plate: string | null;
  readonly coldBox: string;
}

export interface PlanCourier {
  readonly courierId: string;
  readonly accountId: string;
  readonly serviceAreaCode: string;
  readonly vehicles: readonly PlanVehicle[];
}

export interface CoverageHour {
  readonly hour: number;
  readonly planned: number;
  readonly expected: number;
}

export interface ShiftPlanWeek {
  readonly week: string;
  readonly timeZone: string;
  readonly days: readonly string[];
  readonly publishedAt: string | null;
  readonly changedSincePublish: boolean;
  readonly past: boolean;
  readonly shifts: readonly PlannedShift[];
  readonly couriers: readonly PlanCourier[];
  readonly coverage: readonly { readonly date: string; readonly hours: readonly CoverageHour[] }[];
}

export interface SetShiftBody {
  readonly courierId: string;
  readonly date: string;
  readonly start: string;
  readonly minutes: number;
  readonly serviceAreaCode: string;
  readonly vehicleId?: string | null;
}

export interface CopyWeekResult {
  readonly copied: number;
  readonly skipped: number;
}

export interface PublishedWeek {
  readonly week: string;
  readonly publishedAt: string;
  readonly couriers: number;
}

/** A courier near a point, as `GET tracking/admin/couriers/nearest` sends it (id = account id). */
export interface PingRow {
  readonly courierId: string;
  readonly recordedAt: string;
}
