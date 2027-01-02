// The settings API as the panel reads it (apps/api/src/modules/settings/contracts/http.ts).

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
  | 'smart-dispatch'
  | 'dispatch-pay-boost'
  | 'cold-chain-dispatch'
  | 'sign-in'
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

export type SettingCategory = 'pricing' | 'dispatch' | 'operations';
export type ChangeStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

export interface SettingChange {
  readonly id: string;
  readonly section: SettingSection;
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
  readonly kind: 'integer' | 'number' | 'text' | 'boolean' | 'json' | 'list' | 'polygon';
  readonly value: unknown;
  readonly defaultValue: unknown;
}

export interface SectionPage {
  readonly section: SettingSection;
  readonly category: SettingCategory;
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

/** The keys of the settings module (the server checks each command again). */
export const SETTINGS_KEYS = {
  view: 'settings.market.view',
  pricingPropose: 'settings.pricing.propose',
  pricingApprove: 'settings.pricing.approve',
  dispatch: 'settings.dispatch.manage',
  operations: 'settings.operations.manage',
} as const;

/** The key that changes a category's pages. */
export const MANAGE_KEY: Readonly<Record<SettingCategory, string>> = {
  pricing: SETTINGS_KEYS.pricingPropose,
  dispatch: SETTINGS_KEYS.dispatch,
  operations: SETTINGS_KEYS.operations,
};
