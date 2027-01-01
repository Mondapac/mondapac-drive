import { z } from 'zod';

// The `payouts` section of a Market file, owned by the payouts module (Drive's addition to the
// marketplace's Market file, like `delivery`): courier earnings rules, the payout schedule, the
// contractor tax rules and the payment provider's account settings. Kept in its own file so each
// module's section changes without touching the others.

/** Vehicle types, as in the `delivery` section. */
const VEHICLES = ['bicycle', 'motorbike', 'car', 'van'] as const;

/** Minor units of the Market's settlement currency. */
const minor = z.number().int().nonnegative().max(10_000_000);
const minutes = z
  .number()
  .int()
  .nonnegative()
  .max(24 * 60);
const hhmm = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'must be "HH:MM"');
const httpsUrl = z
  .url({ protocol: /^https$/ })
  .max(500)
  .refine((value) => !/[?#]/.test(value), 'must have no query or fragment');

export const payoutsSchema = z.strictObject({
  earnings: z
    .strictObject({
      vehicles: z.partialRecord(
        z.enum(VEHICLES),
        z.strictObject({ perDelivery: minor, perKm: minor }),
      ),
      coldChainBonus: z.strictObject({ ambient: minor, chilled: minor, frozen: minor }),
      waiting: z.strictObject({
        freeMinutes: minutes,
        perMinute: minor,
        maxPaidMinutes: minutes,
      }),
    })
    .refine((earnings) => Object.keys(earnings.vehicles).length > 0, {
      message: 'the earnings rules rate no vehicle',
      path: ['vehicles'],
    }),
  schedule: z.strictObject({
    cadence: z.enum(['weekly', 'daily']),
    /** ISO weekday, 1 (Monday) to 7. */
    weekday: z.number().int().min(1).max(7),
    time: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'must be "HH:MM"'),
  }),
  minimumPayout: minor,
  tax: z.strictObject({
    rateBps: z.number().int().min(0).max(5000),
    onTips: z.boolean(),
    businessIdRequired: z.boolean(),
  }),
  /**
   * Cash out now (handoff 97): a contractor moves settled earnings to a debit card within
   * minutes, for a fee, instead of waiting for the scheduled run. Every value is a setting
   * (section `payouts-instant`, two admins); the file is the default.
   */
  instant: z
    .strictObject({
      /** off: not offered; shadow: the app shows what a cash-out would pay, none is made; on. */
      state: z.enum(['off', 'shadow', 'on']),
      /** The fee: a fixed part plus basis points of the amount cashed out, at least `feeMinimum`. */
      feeFixed: minor,
      feeBps: z.number().int().min(0).max(2000),
      feeMinimum: minor,
      /** The smallest and largest single cash-out, fee included. */
      minimum: minor,
      maximum: minor,
      /** The most cashed out in one local day, fee included, and how many cash-outs a day. */
      dailyCap: minor,
      perDay: z.number().int().min(1).max(20),
      /** Earnings younger than this are not settled yet and wait (a delivery may be reversed). */
      settleMinutes: minutes,
      /** Local hours when a cash-out may be asked, "HH:MM"; from after to spans midnight. */
      hours: z.strictObject({ from: hhmm, to: hhmm }),
    })
    .refine((instant) => instant.minimum <= instant.maximum, {
      message: 'the minimum is above the maximum',
      path: ['minimum'],
    })
    .refine((instant) => instant.maximum <= instant.dailyCap, {
      message: 'one cash-out may not exceed the daily cap',
      path: ['maximum'],
    }),
  /** Earnings statements for tax returns (handoff 97). */
  statements: z.strictObject({
    /** The month (1 to 12) the Market's tax year starts (AU: 7, July). */
    taxYearStartMonth: z.number().int().min(1).max(12),
  }),
  provider: z.strictObject({
    accountCountry: z.string().regex(/^[A-Z]{2}$/, 'must be an ISO 3166 alpha-2 code'),
    onboardingReturnUrl: httpsUrl,
    onboardingRefreshUrl: httpsUrl,
  }),
});
