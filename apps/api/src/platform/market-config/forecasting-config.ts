import { z } from 'zod';

// The `forecasting` section of a Market file (handoff 100): how the demand forecast and its shift
// suggestions are made, and whether they are off, in shadow (seen in the panel only) or on (open
// shifts reach couriers, incentives may read the demand). Every number here is a panel setting
// (Settings > Forecasting); the file holds the defaults. Absent: off, with the defaults below.
// Kept in its own file so this section changes without touching the others.

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The slot lengths a forecast may use: whole quarters of an hour that divide a day. */
export const FORECAST_SLOT_MINUTES = [15, 30, 60] as const;

/** A day whose demand differs from its weekday's usual: a promotion, a public holiday. */
const eventSchema = z.strictObject({
  date: z.string().regex(DATE, 'must be YYYY-MM-DD'),
  /** What the day is, for the panel (no personal data). */
  label: z.string().min(1).max(60),
  /** The day's demand as a percent of a usual day: 150 is half as much again, 0 is closed. */
  percent: z.number().int().min(0).max(1000),
});

const openShiftsSchema = z.strictObject({
  /** The shortest open shift the panel suggests for a gap, in minutes. */
  minMinutes: z
    .number()
    .int()
    .min(60)
    .max(720)
    .refine((value) => value % 15 === 0, { message: 'must be a multiple of 15' })
    .default(120),
  /** How many open shifts one courier may take on one day. */
  maxPerCourierPerDay: z.number().int().min(1).max(4).default(1),
  /** Taking an open shift closes this many minutes before it starts. */
  claimCutoffMinutes: z.number().int().min(0).max(720).default(30),
});

export const forecastingSchema = z
  .strictObject({
    /**
     * `off`: nothing is forecast (bookings are still counted, so history builds up). `shadow`:
     * the panel shows the forecast, suggestions and gaps, and accuracy is tracked, but no open
     * shift reaches a courier. `on`: open shifts can be published to gig couriers and incentives
     * may read the demand.
     */
    state: z.enum(['off', 'shadow', 'on']).default('off'),
    /** How many days ahead, today included. */
    horizonDays: z.number().int().min(1).max(14).default(7),
    /** The length of one forecast slot, in minutes. */
    slotMinutes: z
      .number()
      .int()
      .refine((value) => (FORECAST_SLOT_MINUTES as readonly number[]).includes(value), {
        message: 'must be 15, 30 or 60',
      })
      .default(30),
    /** The weeks of past bookings the seasonal forecast reads. */
    historyWeeks: z.number().int().min(1).max(26).default(8),
    /** Fewer weeks of data than this: the simple baseline (same slot of every day) is used. */
    minHistoryWeeks: z.number().int().min(1).max(26).default(3),
    /** Each older week counts this percent of the week after it (100: all weeks equal). */
    recencyPercent: z.number().int().min(0).max(100).default(80),
    /** How many deliveries one courier is expected to carry in an hour. */
    deliveriesPerCourierHour: z.number().min(0.5).max(20).default(2.5),
    /** Extra couriers suggested over the bare need, in percent. */
    bufferPercent: z.number().int().min(0).max(200).default(15),
    /** The fewest couriers suggested for a slot that expects any delivery. */
    minCouriers: z.number().int().min(0).max(50).default(1),
    /** Promotions and holidays: their percent scales the forecast and their past demand. */
    events: z
      .array(eventSchema)
      .max(100)
      .refine((list) => new Set(list.map((item) => item.date)).size === list.length, {
        message: 'one entry per date',
      })
      .default([]),
    openShifts: openShiftsSchema.default({
      minMinutes: 120,
      maxPerCourierPerDay: 1,
      claimCutoffMinutes: 30,
    }),
    /** The days of past forecasts the accuracy figure (MAPE) covers. */
    accuracyDays: z.number().int().min(7).max(90).default(28),
  })
  .refine((value) => value.minHistoryWeeks <= value.historyWeeks, {
    message: 'minHistoryWeeks must not be more than historyWeeks',
    path: ['minHistoryWeeks'],
  });

export type ForecastingConfig = z.infer<typeof forecastingSchema>;

export const FORECASTING_DEFAULTS: ForecastingConfig = forecastingSchema.parse({});
