// The Market's incentives settings as the domain reads them (Settings > Incentives, handoff 98).
// The shape of the `incentives` section of the Market file; amounts in minor units.

export type IncentivesState = 'off' | 'shadow' | 'on';

export const CAMPAIGN_KINDS = ['peak', 'challenge', 'streak', 'guarantee', 'referral'] as const;
export type CampaignKind = (typeof CAMPAIGN_KINDS)[number];

export interface AmountBound {
  readonly default: number;
  readonly max: number;
}

export interface CountBound {
  readonly default: number;
  readonly min: number;
  readonly max: number;
}

export interface TierLevel {
  readonly code: string;
  readonly minDeliveries: number;
  readonly earlyBookingMinutes: number;
}

export interface IncentiveSettings {
  readonly state: IncentivesState;
  readonly kinds: Readonly<Record<CampaignKind, boolean>>;
  readonly limits: {
    readonly maxCampaignBudget: number;
    readonly monthlyBudget: number;
    readonly maxPerCourierPerDay: number;
    readonly maxCampaignDays: number;
    readonly maxOpenCampaigns: number;
    readonly settleMinutes: number;
  };
  readonly peak: { readonly perDelivery: AmountBound };
  readonly challenge: { readonly deliveries: CountBound; readonly reward: AmountBound };
  readonly streak: {
    readonly days: CountBound;
    readonly minPerDay: CountBound;
    readonly reward: AmountBound;
  };
  readonly guarantee: { readonly hourly: AmountBound; readonly minDeliveries: CountBound };
  readonly referral: {
    readonly deliveries: CountBound;
    readonly withinDays: CountBound;
    readonly reward: AmountBound;
  };
  readonly tiers: {
    readonly enabled: boolean;
    readonly windowDays: number;
    readonly levels: readonly TierLevel[];
  };
  readonly demandMap: {
    readonly enabled: boolean;
    readonly recentMinutes: number;
    readonly busyAt: number;
    readonly quietBelow: number;
    readonly busyGap: number;
    readonly refreshSeconds: number;
  };
}
