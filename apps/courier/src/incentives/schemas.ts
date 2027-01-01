import { z } from 'zod';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const clockTime = z.string().regex(/^\d{2}:\d{2}$/);
const minorUnits = z.string().regex(/^-?\d+$/);
const money = z.object({ amount: minorUnits, currency: z.string().length(3) });
const count = z.number().int().nonnegative();

export const campaignRule = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('peak'), perDelivery: minorUnits }),
  z.object({ kind: z.literal('challenge'), deliveries: count, reward: minorUnits }),
  z.object({ kind: z.literal('streak'), days: count, minPerDay: count, reward: minorUnits }),
  z.object({ kind: z.literal('guarantee'), hourly: minorUnits, minDeliveries: count }),
  z.object({
    kind: z.literal('referral'),
    deliveries: count,
    withinDays: count,
    reward: minorUnits,
  }),
]);
export type CampaignRule = z.infer<typeof campaignRule>;

export const courierCampaign = z.object({
  id: z.string().min(1),
  name: z.string(),
  rule: campaignRule,
  schedule: z.object({
    /** `YYYY-MM-DD` of the Market's calendar, both included. */
    from: day,
    to: day,
    /** `HH:MM` of the Market's clock; both null for the whole day. */
    dailyFrom: clockTime.nullable(),
    dailyTo: clockTime.nullable(),
    /** ISO weekdays, 1 is Monday; empty for every day. */
    weekdays: z.array(z.number().int().min(1).max(7)),
  }),
  areas: z.array(z.string()),
  liveNow: z.boolean(),
  progress: z.object({
    count,
    target: count.nullable(),
    earned: money,
    completed: z.boolean(),
  }),
});
export type CourierCampaign = z.infer<typeof courierCampaign>;

/** `GET /incentives/courier/me` (handoff 98). */
export const courierIncentives = z.object({
  offered: z.boolean(),
  currency: z.string().length(3),
  timeZone: z.string().min(1),
  tier: z
    .object({
      code: z.string().min(1),
      rank: count,
      deliveries: count,
      windowDays: count,
      earlyBookingMinutes: count,
      next: z.object({ code: z.string().min(1), minDeliveries: count }).nullable(),
    })
    .nullable(),
  campaigns: z.array(courierCampaign),
  earnedThisWeek: money,
});
export type CourierIncentives = z.infer<typeof courierIncentives>;

/** `[lng, lat]`, as the API sends points. */
const lngLat = z.tuple([z.number(), z.number()]);

/** `GET /incentives/courier/demand` (handoff 98). */
export const demandMap = z.object({
  offered: z.boolean(),
  source: z.enum(['forecast', 'recent']),
  generatedAt: z.string(),
  refreshSeconds: z.number().int().positive(),
  areas: z.array(
    z.object({
      code: z.string().min(1),
      level: z.enum(['busy', 'steady', 'quiet']),
      bonusNow: z.boolean(),
      boundary: z.array(lngLat).nullable(),
      centre: lngLat.nullable(),
    }),
  ),
});
export type DemandMap = z.infer<typeof demandMap>;
export type DemandArea = DemandMap['areas'][number];
