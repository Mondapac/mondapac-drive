import { parsePlainText } from '@mondapac-drive/shared-kernel';
import { z } from 'zod';
import { DELIVERY_STATUSES, SIMULATION_STEPS } from '../../delivery';
import { WEBHOOK_EVENT_TYPES } from '../../notifications';
import { API_SCOPES } from '../domain/scopes';

// The bodies and queries of the public API v1 (package 104) beyond the booking and quote bodies,
// which are delivery's own (one contract for the carrier routes and v1).

const plainText = (schema: z.ZodString) =>
  schema.refine((value) => parsePlainText(value).ok, {
    message: 'must not contain control or invisible formatting characters',
  });

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);

/** `GET /v1/deliveries`: a page newest first, after the cursor, of some statuses or one reference. */
export const listQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  starting_after: z
    .string()
    .transform((value) => value.toLowerCase())
    .pipe(uuid)
    .optional(),
  status: z
    .string()
    .max(200)
    .transform((value) => value.split(',').map((item) => item.trim().toUpperCase()))
    .pipe(z.array(z.enum(DELIVERY_STATUSES)).min(1).max(DELIVERY_STATUSES.length))
    .optional(),
  external_reference: plainText(z.string().min(1).max(128)).optional(),
});

/** `PATCH /v1/deliveries/:id/instructions`: the drop-off contact and notes, before pickup. */
export const instructionsBody = z
  .strictObject({
    contactName: plainText(z.string().min(1).max(120)).optional(),
    contactPhone: z
      .string()
      .regex(/^\+?[0-9 ]{6,20}$/u)
      .optional(),
    /** An empty string removes the notes. */
    notes: plainText(z.string().max(500)).optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'name at least one of contactName, contactPhone, notes',
  });

/** `POST /v1/deliveries/:id/cancel`. */
export const cancelBody = z.strictObject({ reason: plainText(z.string().min(1).max(500)) });

/** `POST /v1/sandbox/deliveries/:id/advance`: the next courier step, or a failure at the door. */
export const advanceBody = z.strictObject({ step: z.enum(SIMULATION_STEPS).default('next') });

const eventTypes = z.array(z.enum(WEBHOOK_EVENT_TYPES)).min(1).max(WEBHOOK_EVENT_TYPES.length);

/** `POST /v1/webhook-endpoints`. */
export const webhookBody = z.strictObject({ url: z.string().min(1).max(2048), eventTypes });

/** `PUT /v1/webhook-endpoints/:id/event-types`. */
export const eventTypesBody = z.strictObject({ eventTypes });

/** `PUT /merchant-api/admin/merchants/:merchantId/keys/:keyId/profile`. */
export const profileBody = z.strictObject({
  scopes: z.array(z.enum(API_SCOPES)).min(1).max(API_SCOPES.length),
  requestsPerMinute: z.number().int().min(1).max(10_000).nullable(),
});
