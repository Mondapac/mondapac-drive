import { z } from 'zod';

// The `places` section of a Market file (package 94): address memory (notes, access codes, the
// learned pin, the low-confidence warning) and automatic arrival. Every leaf is a panel setting
// (Settings > Places); the file holds the defaults.

const whole = (min: number, max: number) => z.number().int().min(min).max(max);

export const placesSchema = z
  .strictObject({
    autoArrival: z.strictObject({
      /** `shadow` only records what would have happened; `on` records the arrival. */
      mode: z.enum(['off', 'shadow', 'on']),
      radiusMetres: whole(10, 500),
      dwellSeconds: whole(0, 600),
      maxAccuracyMetres: whole(5, 200),
      undoSeconds: whole(0, 900),
    }),
    notes: z.strictObject({
      enabled: z.boolean(),
      accessCodes: z.boolean(),
      retentionDays: whole(1, 1825),
      maxLength: whole(20, 1000),
      /** Notes one courier may add to one place in 24 hours. */
      maxPerCourierPerDay: whole(1, 20),
      /** Notes kept per place; the oldest go first. */
      maxPerPlace: whole(1, 500),
    }),
    learnedPin: z.strictObject({
      enabled: z.boolean(),
      minSamples: whole(1, 50),
      maxSamples: whole(3, 100),
      maxShiftMetres: whole(10, 5000),
    }),
    lowConfidence: z.strictObject({
      warn: z.boolean(),
      pinGapMetres: whole(10, 5000),
    }),
  })
  .refine((places) => places.learnedPin.minSamples <= places.learnedPin.maxSamples, {
    path: ['learnedPin', 'minSamples'],
    message: 'must not be more than maxSamples',
  });

export type PlacesMarketConfig = z.infer<typeof placesSchema>;
