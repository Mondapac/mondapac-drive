import { z } from 'zod';

// The `incentives` section of a Market file (handoff 98): courier incentive campaigns (peak
// bonus, challenge, streak, guaranteed hourly minimum, referral bonus), the tiers couriers reach
// by completed deliveries only, and the live demand map. Every number is a panel setting
// (Settings > Incentives, a money section: a second admin approves a change); the file holds the
// defaults. Amounts are integer minor units of the Market's settlement currency. Absent: off.
// Kept in its own file so this section changes without touching the others.

const minor = (max: number) => z.number().int().min(0).max(max);
const AMOUNT_CEILING = 100_000_000;

/** The default and the ceiling of one amount a campaign form offers. */
const amountBound = (defaults: { value: number; max: number }) =>
  z
    .strictObject({ default: minor(AMOUNT_CEILING), max: minor(AMOUNT_CEILING) })
    .refine((value) => value.default <= value.max, { message: 'default must not exceed max' })
    .default({ default: defaults.value, max: defaults.max });

/** The default and the bounds of one count a campaign form offers. */
const countBound = (defaults: { value: number; min: number; max: number }, ceiling: number) =>
  z
    .strictObject({
      default: z.number().int().min(1).max(ceiling),
      min: z.number().int().min(1).max(ceiling),
      max: z.number().int().min(1).max(ceiling),
    })
    .refine((value) => value.min <= value.default && value.default <= value.max, {
      message: 'min <= default <= max',
    })
    .default({ default: defaults.value, min: defaults.min, max: defaults.max });

const kindsSchema = z
  .strictObject({
    peak: z.boolean().default(true),
    challenge: z.boolean().default(true),
    streak: z.boolean().default(true),
    guarantee: z.boolean().default(true),
    referral: z.boolean().default(true),
  })
  .default({ peak: true, challenge: true, streak: true, guarantee: true, referral: true });

const limitsSchema = z
  .strictObject({
    /** The largest budget one campaign may have. */
    maxCampaignBudget: minor(AMOUNT_CEILING).default(500_000),
    /** What all campaigns together may pay in one local month (granted awards); always a cap. */
    monthlyBudget: minor(AMOUNT_CEILING).min(1).default(2_000_000),
    /** The most one courier may be awarded in one local day across campaigns; always a cap. */
    maxPerCourierPerDay: minor(AMOUNT_CEILING).min(1).default(10_000),
    /** The longest a campaign may run, in days. */
    maxCampaignDays: z.number().int().min(1).max(92).default(31),
    /** How many campaigns may be pending, scheduled or active at once. */
    maxOpenCampaigns: z.number().int().min(1).max(100).default(20),
    /** Minutes after a guarantee window's end before its top-ups are worked out (pay settles). */
    settleMinutes: z.number().int().min(5).max(720).default(60),
  })
  .default({
    maxCampaignBudget: 500_000,
    monthlyBudget: 2_000_000,
    maxPerCourierPerDay: 10_000,
    maxCampaignDays: 31,
    maxOpenCampaigns: 20,
    settleMinutes: 60,
  });

const peakSchema = z
  .strictObject({ perDelivery: amountBound({ value: 200, max: 2_000 }) })
  .default({ perDelivery: { default: 200, max: 2_000 } });

const challengeSchema = z
  .strictObject({
    deliveries: countBound({ value: 20, min: 3, max: 200 }, 1000),
    reward: amountBound({ value: 3_000, max: 20_000 }),
  })
  .default({
    deliveries: { default: 20, min: 3, max: 200 },
    reward: { default: 3_000, max: 20_000 },
  });

const streakSchema = z
  .strictObject({
    days: countBound({ value: 5, min: 2, max: 14 }, 31),
    minPerDay: countBound({ value: 3, min: 1, max: 20 }, 100),
    reward: amountBound({ value: 3_000, max: 20_000 }),
  })
  .default({
    days: { default: 5, min: 2, max: 14 },
    minPerDay: { default: 3, min: 1, max: 20 },
    reward: { default: 3_000, max: 20_000 },
  });

const guaranteeSchema = z
  .strictObject({
    hourly: amountBound({ value: 2_500, max: 6_000 }),
    minDeliveries: countBound({ value: 1, min: 1, max: 10 }, 50),
  })
  .default({
    hourly: { default: 2_500, max: 6_000 },
    minDeliveries: { default: 1, min: 1, max: 10 },
  });

const referralSchema = z
  .strictObject({
    deliveries: countBound({ value: 20, min: 1, max: 200 }, 1000),
    withinDays: countBound({ value: 30, min: 7, max: 90 }, 365),
    reward: amountBound({ value: 10_000, max: 50_000 }),
  })
  .default({
    deliveries: { default: 20, min: 1, max: 200 },
    withinDays: { default: 30, min: 7, max: 90 },
    reward: { default: 10_000, max: 50_000 },
  });

const CODE = /^[a-z][a-z0-9-]{1,19}$/;

const levelSchema = z.strictObject({
  /** A short code the apps translate (`base`, `silver`, `gold`). */
  code: z.string().regex(CODE),
  /** Completed deliveries in the window to reach the level. */
  minDeliveries: z.number().int().min(0).max(10_000),
  /** How much earlier than the first level a courier of this level may take a new open shift. */
  earlyBookingMinutes: z.number().int().min(0).max(1_440),
});

const tiersSchema = z
  .strictObject({
    enabled: z.boolean().default(true),
    /** The days of completed deliveries a tier counts (rolling). */
    windowDays: z.number().int().min(7).max(120).default(28),
    levels: z
      .array(levelSchema)
      .min(1)
      .max(6)
      .refine((levels) => levels[0]?.minDeliveries === 0 && levels[0].earlyBookingMinutes === 0, {
        message: 'the first level starts at 0 deliveries and 0 minutes',
      })
      .refine(
        (levels) =>
          levels.every(
            (level, index) =>
              index === 0 ||
              (level.minDeliveries > levels[index - 1]!.minDeliveries &&
                level.earlyBookingMinutes >= levels[index - 1]!.earlyBookingMinutes),
          ),
        { message: 'levels rise in deliveries, and never fall in minutes' },
      )
      .refine((levels) => new Set(levels.map((level) => level.code)).size === levels.length, {
        message: 'one level per code',
      })
      .default([
        { code: 'base', minDeliveries: 0, earlyBookingMinutes: 0 },
        { code: 'silver', minDeliveries: 60, earlyBookingMinutes: 60 },
        { code: 'gold', minDeliveries: 150, earlyBookingMinutes: 180 },
      ]),
  })
  .default({
    enabled: true,
    windowDays: 28,
    levels: [
      { code: 'base', minDeliveries: 0, earlyBookingMinutes: 0 },
      { code: 'silver', minDeliveries: 60, earlyBookingMinutes: 60 },
      { code: 'gold', minDeliveries: 150, earlyBookingMinutes: 180 },
    ],
  });

const demandMapSchema = z
  .strictObject({
    enabled: z.boolean().default(true),
    /** Without the forecast: the bookings of the last this many minutes are counted. */
    recentMinutes: z.number().int().min(10).max(180).default(30),
    /** Recent bookings per area at or over which it shows busy. */
    busyAt: z.number().int().min(1).max(500).default(6),
    /** Recent bookings per area under which it shows quiet. */
    quietBelow: z.number().int().min(0).max(500).default(2),
    /** With the forecast: a gap of at least this many couriers shows busy. */
    busyGap: z.number().int().min(1).max(50).default(1),
    /** How often the app asks again, in seconds. */
    refreshSeconds: z.number().int().min(30).max(900).default(60),
  })
  .refine((value) => value.quietBelow <= value.busyAt, {
    message: 'quietBelow must not be more than busyAt',
    path: ['quietBelow'],
  })
  .default({
    enabled: true,
    recentMinutes: 30,
    busyAt: 6,
    quietBelow: 2,
    busyGap: 1,
    refreshSeconds: 60,
  });

export const incentivesSchema = z.strictObject({
  /**
   * `off`: nothing is worked out. `shadow`: campaigns run and their awards are worked out and
   * shown in the panel, but nobody is paid, couriers see nothing and tiers change nothing.
   * `on`: couriers see campaigns, tiers and the demand map, and awards are paid.
   */
  state: z.enum(['off', 'shadow', 'on']).default('off'),
  /** Which campaign kinds admins may create. */
  kinds: kindsSchema,
  limits: limitsSchema,
  peak: peakSchema,
  challenge: challengeSchema,
  streak: streakSchema,
  guarantee: guaranteeSchema,
  referral: referralSchema,
  tiers: tiersSchema,
  demandMap: demandMapSchema,
});

export type IncentivesConfig = z.infer<typeof incentivesSchema>;

export const INCENTIVES_DEFAULTS: IncentivesConfig = incentivesSchema.parse({});
