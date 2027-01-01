/**
 * The HTTP contract of courier incentives (handoff 98), fixed for the panel and the courier app.
 * Wire shapes only: every id is a string, every instant an ISO-8601 UTC string, every date
 * `YYYY-MM-DD` in the Market's time zone, every clock time `HH:MM` in the Market's time zone,
 * money as {@link Money} (integer minor units as decimal text plus ISO 4217).
 *
 * Populations and transports:
 * - Admin routes `/incentives/admin/*`: the admin cookie session, `x-csrf-token` on unsafe
 *   methods. Reading needs `incentives.campaign.view`; creating and cancelling
 *   `incentives.campaign.manage`; approving or rejecting `incentives.campaign.approve` and being
 *   another admin than the one who created the campaign (two admins: money).
 * - Courier routes `/incentives/courier/*`: the courier's bearer session (the courier app).
 *
 * Errors are the platform's `{ code, message?, details? }`: 400 validation.failed (fields and
 * issue codes), 404 incentives.campaign.not-found, 409 incentives.off (the section's state is
 * off), 409 incentives.campaign.conflict (changed meanwhile: read and retry), 409
 * incentives.campaign.not-pending / incentives.campaign.ended, 403
 * incentives.campaign.same-admin (the creator cannot approve), 422 for a broken campaign rule
 * (codes `incentives.campaign.*`, listed in docs/incentives/courier-incentives.md), 403
 * access.denied without the route's key.
 */

/** Integer minor units as a string, plus ISO 4217: the payouts wire shape. */
export interface Money {
  readonly amount: string;
  readonly currency: string;
}

/** `off`: nothing runs. `shadow`: awards are worked out and shown in the panel, nobody is paid and couriers see nothing. `on`: couriers see campaigns and awards are paid into their balance. */
export type IncentivesState = 'off' | 'shadow' | 'on';

/**
 * The campaign kinds:
 * - `peak`: a fixed amount for every delivery made in the areas inside the time window.
 * - `challenge`: a reward once a courier makes `deliveries` deliveries within the campaign.
 * - `streak`: a reward once a courier makes at least `minPerDay` deliveries on `days`
 *   consecutive days of the campaign (days, never consecutive offers: declining is never counted).
 * - `guarantee`: an hourly minimum for time online inside the daily window: a courier who made
 *   at least `minDeliveries` deliveries in the areas that day is topped up to `hourly` per online
 *   hour in the window (delivery pay before tax, tips not counted).
 * - `referral`: a reward to a driver recruited by an agent (agents module) who makes
 *   `deliveries` deliveries within `withinDays` of the referral's start.
 */
export type CampaignKind = 'peak' | 'challenge' | 'streak' | 'guarantee' | 'referral';

/** `pending`: waits for a second admin. `scheduled`/`active`/`ended`: approved, by time. `exhausted`: its budget is spent. */
export type CampaignStatus =
  'pending' | 'scheduled' | 'active' | 'ended' | 'exhausted' | 'rejected' | 'cancelled';

/** The rule of a campaign, by kind. Amounts in minor units as decimal text (Market currency). */
export type CampaignRule =
  | { readonly kind: 'peak'; readonly perDelivery: string }
  | { readonly kind: 'challenge'; readonly deliveries: number; readonly reward: string }
  | {
      readonly kind: 'streak';
      readonly days: number;
      readonly minPerDay: number;
      readonly reward: string;
    }
  | { readonly kind: 'guarantee'; readonly hourly: string; readonly minDeliveries: number }
  | {
      readonly kind: 'referral';
      readonly deliveries: number;
      readonly withinDays: number;
      readonly reward: string;
    };

/** When a campaign counts: its dates, and optionally a daily clock window and weekdays. */
export interface CampaignSchedule {
  /** First local day, included. */
  readonly from: string;
  /** Last local day, included. */
  readonly to: string;
  /** `HH:MM` local; both null for the whole day. `to` after `from` (no window over midnight). */
  readonly dailyFrom: string | null;
  readonly dailyTo: string | null;
  /** ISO weekdays 1 (Monday) to 7; empty for every day. */
  readonly weekdays: readonly number[];
}

/** `POST /incentives/admin/campaigns` body. */
export interface NewCampaign {
  /** Shown to couriers; 3 to 60 characters, no personal data. */
  readonly name: string;
  readonly rule: CampaignRule;
  readonly schedule: CampaignSchedule;
  /** Service area codes; empty for every area of the Market. */
  readonly areas: readonly string[];
  /** The most the campaign may pay in total, minor units as decimal text. */
  readonly budget: string;
}

/** `POST .../reject` and `POST .../cancel` body. */
export interface DecisionNote {
  /** Optional, at most 200 characters. */
  readonly note?: string;
}

export interface Campaign {
  readonly id: string;
  readonly name: string;
  readonly status: CampaignStatus;
  readonly rule: CampaignRule;
  readonly schedule: CampaignSchedule;
  readonly areas: readonly string[];
  readonly budget: Money;
  /** Awarded so far (paid, or worked out in shadow). */
  readonly spent: Money;
  readonly awards: number;
  readonly couriers: number;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly decisionNote: string | null;
  readonly cancelledBy: string | null;
  readonly cancelledAt: string | null;
}

/** `GET /incentives/admin/campaigns?status=&cursor=&limit=` (newest first). */
export interface CampaignList {
  readonly state: IncentivesState;
  readonly currency: string;
  readonly campaigns: readonly Campaign[];
  readonly nextCursor: string | null;
}

/** One award: `shadow` was worked out while the section was in shadow (never paid). */
export interface Award {
  readonly id: string;
  readonly campaignId: string;
  /** The courier's identity account id. */
  readonly courierId: string;
  readonly amount: Money;
  readonly mode: 'shadow' | 'granted';
  /** What earned it: `delivery:<id>`, `day:<YYYY-MM-DD>`, `challenge`, `streak` or `referral`. */
  readonly reason: string;
  readonly localDate: string;
  readonly recordedAt: string;
}

/** `GET /incentives/admin/campaigns/:id/awards?cursor=&limit=` (newest first). */
export interface AwardList {
  readonly awards: readonly Award[];
  readonly nextCursor: string | null;
}

/** `GET /incentives/admin/report?from=&to=` (local dates, at most 366 days; default this month). */
export interface CostReport {
  readonly from: string;
  readonly to: string;
  readonly currency: string;
  readonly granted: Money;
  readonly shadow: Money;
  /** The Market's monthly cap and what this local month used of it (granted only). */
  readonly monthlyBudget: Money;
  readonly monthUsed: Money;
  readonly byCampaign: readonly {
    readonly campaignId: string;
    readonly name: string;
    readonly kind: CampaignKind;
    readonly granted: Money;
    readonly shadow: Money;
    readonly awards: number;
    readonly couriers: number;
  }[];
  readonly byDay: readonly {
    readonly date: string;
    readonly granted: Money;
    readonly shadow: Money;
  }[];
}

/** A tier level (Settings > Incentives): reached by completed deliveries only. */
export interface TierLevel {
  readonly code: string;
  readonly rank: number;
  readonly minDeliveries: number;
  /** How much earlier than the first level this level may take a new open shift. */
  readonly earlyBookingMinutes: number;
}

/** `GET /incentives/admin/tiers`: how many couriers are at each level now. */
export interface TierOverview {
  readonly enabled: boolean;
  readonly windowDays: number;
  readonly levels: readonly (TierLevel & { readonly couriers: number })[];
}

/** `GET /incentives/courier/me`: what the courier app's Incentives screen shows. */
export interface CourierIncentives {
  /** False unless the state is on: then nothing else is filled. */
  readonly offered: boolean;
  readonly currency: string;
  readonly timeZone: string;
  readonly tier: {
    readonly code: string;
    readonly rank: number;
    /** Completed deliveries in the last `windowDays` days. */
    readonly deliveries: number;
    readonly windowDays: number;
    readonly earlyBookingMinutes: number;
    readonly next: { readonly code: string; readonly minDeliveries: number } | null;
  } | null;
  readonly campaigns: readonly CourierCampaign[];
  /** Awards paid this local week (Monday first). */
  readonly earnedThisWeek: Money;
}

export interface CourierCampaign {
  readonly id: string;
  readonly name: string;
  readonly rule: CampaignRule;
  readonly schedule: CampaignSchedule;
  readonly areas: readonly string[];
  /** Whether it counts right now (inside its dates, weekday and daily window). */
  readonly liveNow: boolean;
  readonly progress: {
    /** Deliveries (challenge, referral), consecutive days (streak), deliveries paid (peak, guarantee days). */
    readonly count: number;
    /** The goal; null for peak and guarantee (no goal). */
    readonly target: number | null;
    readonly earned: Money;
    readonly completed: boolean;
  };
}

/** `GET /incentives/courier/demand`: the live demand map. */
export interface DemandMap {
  readonly offered: boolean;
  /** `forecast` from the demand forecast (forecasting on), else `recent` bookings. */
  readonly source: 'forecast' | 'recent';
  readonly generatedAt: string;
  /** How long the app should wait before asking again. */
  readonly refreshSeconds: number;
  readonly areas: readonly {
    readonly code: string;
    readonly level: 'busy' | 'steady' | 'quiet';
    /** A peak campaign pays extra here right now. */
    readonly bonusNow: boolean;
    /** The drawn boundary `[lng, lat][]`, or null when the area has none. */
    readonly boundary: readonly (readonly [number, number])[] | null;
    /** The boundary's centre, or null. */
    readonly centre: readonly [number, number] | null;
  }[];
}
