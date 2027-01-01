import { z } from 'zod';
import { Temporal } from '@mondapac-drive/shared-kernel';

// What the feedback routes accept (handoff 95). Bodies are strict; texts are bounded here and
// again by the Market's settings in the domain.

const TEXT = z.string().max(2000);
const TAGS = z.array(z.string().regex(/^[a-z][a-z0-9-]{1,39}$/)).max(20);
const INSTANT = z
  .string()
  .max(40)
  .transform((value, context) => {
    try {
      return Temporal.Instant.from(value);
    } catch {
      context.addIssue({ code: 'custom', message: 'not an instant' });
      return z.NEVER;
    }
  });

export const languageQuery = z.object({
  lang: z
    .string()
    .regex(/^[a-z]{2,3}$/)
    .optional(),
});

export const preferencesBody = z
  .strictObject({
    dropPreference: z.enum(['leave_at_door', 'hand_to_me']).nullable().optional(),
    instructions: TEXT.nullable().optional(),
    safePlace: TEXT.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { message: 'nothing to change' });

export const requestBody = z.strictObject({
  kind: z.enum(['reschedule', 'redelivery']),
  windowStart: INSTANT,
});

export const recipientRatingBody = z.strictObject({
  score: z.number().int().min(1).max(5),
  tags: TAGS.default([]),
  comment: TEXT.nullable().optional(),
});

export const problemBody = z.strictObject({
  type: z.string().regex(/^[a-z][a-z-]{1,23}$/),
  comment: TEXT.nullable().optional(),
});

export const tipBody = z.strictObject({ amount: z.number().int().min(1).max(10_000_000) });

export const courierRatingBody = z.strictObject({
  target: z.enum(['pickup', 'dropoff']),
  score: z.number().int().min(1).max(5),
  tags: TAGS.default([]),
  comment: TEXT.nullable().optional(),
});

const page = {
  skip: z.coerce.number().int().min(0).max(100_000).default(0),
  take: z.coerce.number().int().min(1).max(100).default(25),
};

export const ratingsQuery = z.object({
  review: z.enum(['none', 'open', 'closed']).optional(),
  target: z.enum(['delivery', 'pickup', 'dropoff']).optional(),
  courier: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .optional(),
  maxScore: z.coerce.number().int().min(1).max(5).optional(),
  days: z.coerce.number().int().min(1).max(365).optional(),
  ...page,
});

export const statusQuery = <S extends string>(statuses: readonly [S, ...S[]]) =>
  z.object({ status: z.enum(statuses).optional(), ...page });

export const pageQuery = z.object(page);

export const summaryQuery = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((days) => [7, 30, 90].includes(days), { message: '7, 30 or 90' })
    .default(30),
});

export const noteBody = z.strictObject({ note: z.string().max(1000).nullable().optional() });

export const outcomeBody = z.strictObject({ outcome: z.enum(['done', 'declined']) });
