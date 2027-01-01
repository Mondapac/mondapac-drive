import { Temporal } from '@mondapac-drive/shared-kernel';
import { z } from 'zod';
import { DELIVERY_STATUSES } from '../../delivery';

// The portal's own queries and bodies (package 106). The booking, quote, instructions, cancel and
// webhook bodies are delivery's and the API v1's, so there is one contract for each.

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
const day = z.iso.date().transform((value) => Temporal.PlainDate.from(value));

/** `GET merchant-portal/deliveries`: newest first, searched and filtered; days of the Market. */
export const portalListQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  starting_after: uuid.optional(),
  status: z
    .string()
    .max(200)
    .transform((value) => value.split(',').map((item) => item.trim().toUpperCase()))
    .pipe(z.array(z.enum(DELIVERY_STATUSES)).min(1).max(DELIVERY_STATUSES.length))
    .optional(),
  q: z.string().max(128).optional(),
  from: day.optional(),
  to: day.optional(),
});

export const idempotencyKey = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,64}$/u)
  .optional();

export const importBody = z.strictObject({
  csv: z.string().min(1),
  dryRun: z.boolean().default(false),
});
