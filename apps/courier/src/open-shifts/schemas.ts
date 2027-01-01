import { z } from 'zod';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** One open shift as `forecasting/courier/open-shifts` answers it (handoff 100). */
export const courierOpenShift = z.object({
  id: z.string().min(1),
  serviceAreaCode: z.string().min(1),
  /** `YYYY-MM-DD` of the Market's clock. */
  date: day,
  /** `HH:MM` of the Market's clock. */
  start: z.string().regex(/^\d{2}:\d{2}$/),
  minutes: z.number().int().positive(),
  wanted: z.number().int().nonnegative(),
  taken: z.number().int().nonnegative(),
  /** This courier took it. */
  mine: z.boolean(),
});
export type CourierOpenShift = z.infer<typeof courierOpenShift>;

/** `GET /forecasting/courier/open-shifts`: empty with `offered` false unless the forecast is on. */
export const courierOpenShifts = z.object({
  timeZone: z.string().min(1),
  offered: z.boolean(),
  shifts: z.array(courierOpenShift),
});
export type CourierOpenShifts = z.infer<typeof courierOpenShifts>;
