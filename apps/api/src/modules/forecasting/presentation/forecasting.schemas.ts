import { z } from 'zod';

const AREA = /^[A-Za-z0-9_-]{1,64}$/;

/** `?area=` of the forecast and its accuracy. */
export const forecastQuery = z.object({ area: z.string().regex(AREA).optional() });

/** A new open shift (the panel fills it from a gap). */
export const openShiftBody = z.strictObject({
  serviceAreaCode: z.string().regex(AREA),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  start: z.string().regex(/^\d{2}:\d{2}$/),
  minutes: z.number().int().min(60).max(720),
  wanted: z.number().int().min(1).max(50),
});
