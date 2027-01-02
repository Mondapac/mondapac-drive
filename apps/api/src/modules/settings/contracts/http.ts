// The settings API as the panel reads it (package 69). Times are ISO 8601 instants; money leaves
// are integer minor units of `context.currency`; account ids name admins (the panel shows names).

export type SettingSection =
  | 'rate-card'
  | 'dispatch-rules'
  | 'service-level'
  | 'scheduling'
  | 'operating-hours'
  | 'recipient-texts'
  | 'service-areas'
  | 'planner'
  | 'courier-pay'
  | 'courier-rules'
  | 'surcharges'
  | 'weather'
  | 'sign-in'
  | 'smart-dispatch'
  | 'dispatch-pay-boost'
  | 'cold-chain-dispatch'
  | 'ai'
  | 'incidents'
  | 'eta-watch'
  | 'seller-sla'
  | 'scanning'
  | 'places'
  | 'forecasting'
  | 'quote-terms'
  | 'payouts-instant'
  | 'communications'
  | 'merchant-api'
  | 'safety'
  | 'merchant-portal';

export type ChangeStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

export interface SettingChange {
  readonly id: string;
  readonly section: SettingSection;
  /** Leaf path to value; null put the section back to the defaults. */
  readonly values: Readonly<Record<string, unknown>> | null;
  readonly effectiveFrom: string;
  readonly status: ChangeStatus;
  readonly note: string | null;
  readonly proposedBy: string;
  readonly proposedAt: string;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly decisionNote: string | null;
}

export interface SettingLeaf {
  readonly path: string;
  /** `list` is a whole array (planner windows); `polygon` an area boundary as `[lng, lat]` corners or null. */
  readonly kind: 'integer' | 'number' | 'text' | 'boolean' | 'json' | 'list' | 'polygon';
  readonly value: unknown;
  readonly defaultValue: unknown;
}

/** GET /settings/admin/sections/:section */
export interface SectionPage {
  readonly section: SettingSection;
  readonly category: 'pricing' | 'dispatch' | 'operations';
  readonly needsApproval: boolean;
  readonly leaves: readonly SettingLeaf[];
  readonly context: {
    readonly currency: string;
    readonly timeZone: string;
    readonly taxRateBps: number;
    readonly pricesIncludeTax: boolean;
    readonly areas: readonly { readonly code: string; readonly postcodes: readonly string[] }[];
  };
  readonly inForce: SettingChange | null;
  readonly scheduled: readonly SettingChange[];
  readonly pending: SettingChange | null;
  readonly history: readonly SettingChange[];
}

/** GET /settings/admin/changes?status= */
export interface ChangeList {
  readonly items: readonly SettingChange[];
}

/**
 * POST /settings/admin/{pricing|dispatch|operations}/changes. `values` null puts the section
 * back to the defaults; `effectiveFrom` absent is now, else an instant with offset or a local
 * `YYYY-MM-DDTHH:MM` in the Market's zone.
 */
export interface ProposeChangeBody {
  readonly section: SettingSection;
  readonly values: Readonly<Record<string, unknown>> | null;
  readonly effectiveFrom?: string | null;
  readonly note?: string | null;
}

/** POST .../changes/:id/{approve|reject|withdraw} */
export interface DecideChangeBody {
  readonly note?: string | null;
}

/** GET /settings/admin/ai/status (handoff 84): numbers and codes only, never a key. */
export interface AiStatus {
  readonly killSwitch: boolean;
  readonly keys: Readonly<Record<string, boolean>>;
  /** `problem`: not-checked, region, no-key, retired or unknown-model; null when callable. */
  readonly models: readonly { readonly family: string; readonly problem: string | null }[];
  readonly capabilities: readonly {
    readonly id: string;
    readonly dataCategories: readonly string[];
    readonly on: boolean;
    /** kill-switch, emergency-stop, off, no-route or over-budget; null when on. */
    readonly reason: string | null;
  }[];
  /** US micro-dollars (1e-6 USD) held or spent today and this month, in the Market's zone. */
  readonly spend: {
    readonly marketDayMicroUsd: number;
    readonly marketMonthMicroUsd: number;
    readonly capabilityDayMicroUsd: Readonly<Record<string, number>>;
  };
}
