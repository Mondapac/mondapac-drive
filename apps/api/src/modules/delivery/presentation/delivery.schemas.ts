import { parsePlainText, Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { z } from 'zod';
import { CREDIT_SHARES, FAILURE_REASONS } from '../domain/admin-operations';
import { DELIVERY_STATUSES } from '../domain/delivery-status';
import { TEMPERATURES } from '../domain/parcel';
import { canonicalLanguageTag } from '../domain/recipient-language';
import { VEHICLE_TYPES } from '../domain/vehicle';

/**
 * Free text a person reads (a stop's address, contact, notes, a reason): no control, bidi or
 * other invisible formatting character, which could make a panel or the courier app show it as
 * something else (Hassan, WP2 review). The kernel's plain-text rule, as identity's names.
 */
const plainText = (schema: z.ZodString) =>
  schema.refine((value) => parsePlainText(value).ok, {
    message: 'must not contain control or invisible formatting characters',
  });

const point = z.strictObject({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

const postcode = z.string().regex(/^[0-9A-Za-z -]{3,10}$/);

const window = z
  .strictObject({ start: z.iso.datetime({ offset: true }), end: z.iso.datetime({ offset: true }) })
  .transform((w) => ({
    start: Temporal.Instant.from(w.start),
    end: Temporal.Instant.from(w.end),
  }));

const parcel = z.strictObject({
  weightGrams: z.number().int().positive(),
  volumeLitres: z.number().int().positive(),
  temperature: z.enum(TEMPERATURES),
});

const shared = {
  parcel,
  mode: z.enum(['on_demand', 'scheduled']),
  window: window.optional(),
  vehicle: z.enum(VEHICLE_TYPES).optional(),
};

const address = plainText(z.string().min(3).max(300));

/** A quoted stop: its point, or an address to geocode (with the postcode), or both. */
const quoteStop = z
  .strictObject({ postcode, point: point.optional(), address: address.optional() })
  .refine((stop) => stop.point !== undefined || stop.address !== undefined, {
    message: 'give the point or the address',
    path: ['point'],
  });

export const quoteBody = z.strictObject({
  pickup: quoteStop,
  dropoff: quoteStop,
  ...shared,
});

/** A booked stop; without a point it is geocoded from the address and postcode. */
const stop = z.strictObject({
  address,
  postcode,
  point: point.optional(),
  contactName: plainText(z.string().min(1).max(120)),
  contactPhone: z.string().regex(/^\+?[0-9 ]{6,20}$/),
  notes: plainText(z.string().max(500)).optional(),
});

/**
 * The recipient's language for the SMS, a BCP 47 tag such as `en`, `fa` or `pt-BR` (see
 * `canonicalLanguageTag`), stored in canonical case. Optional: absent, the recipient gets the
 * Market's language.
 */
const language = z
  .string()
  .max(12)
  .transform((value, ctx) => {
    const tag = canonicalLanguageTag(value);
    if (tag === undefined) {
      ctx.addIssue({ code: 'custom', message: 'must be a language tag such as en, fa or pt-BR' });
      return z.NEVER;
    }
    return tag;
  });

/** The drop-off of a booking: a stop, and the recipient's language. */
const dropoffStop = stop.extend({ language: language.optional() });

/** A booking: the merchant is the API key's, never a field. */
export const createDeliveryBody = z.strictObject({
  externalReference: plainText(z.string().min(1).max(128)),
  /**
   * The reference the recipient sees in SMS and on the tracking page (package 109), such as a
   * short order number; absent, `externalReference` is shown. No personal data.
   */
  displayReference: z
    .string()
    .regex(/^[A-Za-z0-9\-_#]{1,32}$/)
    .optional(),
  pickup: stop,
  dropoff: dropoffStop,
  /** Minor units as decimal text, as every amount in this API (JSON has no 64-bit integer). */
  expectedTotal: z
    .string()
    .regex(/^(0|[1-9][0-9]{0,15})$/)
    .transform((value) => BigInt(value))
    .optional(),
  /**
   * What the marketplace charged its customer for delivery at checkout, minor units of the
   * Market's currency (package 67): decimal text like `expectedTotal`, or a whole number. Not
   * reported when absent. Kept for settlement reconciliation; never in an event.
   */
  checkoutFee: z
    .union([
      z.string().regex(/^(0|[1-9][0-9]{0,15})$/),
      z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    ])
    .transform((value) => BigInt(value))
    .optional(),
  /**
   * The seller's expected prep minutes (package 101): the order is expected ready this long
   * after booking. At most the Market's `seller-sla` longest (checked by the use case).
   */
  prepMinutes: z.number().int().min(0).max(240).optional(),
  /**
   * The parcels (package 93), each with the merchant's barcode or none: one without gets a Drive
   * code and label. Absent: one Drive-labelled parcel.
   */
  parcels: z
    .array(z.strictObject({ barcode: z.string().min(1).max(64).optional() }))
    .min(1)
    .max(50)
    .optional(),
  /**
   * A return (package 102): the pickup is the customer, the drop-off the seller or a hub. The type
   * is one of the Market's return types (its fee is added to the price); `rmaReference` is the
   * merchant's return id; `originalDeliveryId` the delivered delivery it returns, if Drive
   * delivered it.
   */
  return: z
    .strictObject({
      type: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/u),
      rmaReference: z.string().min(1).max(128).optional(),
      originalDeliveryId: z
        .uuid()
        .transform((value) => value as Id<'Delivery'>)
        .optional(),
    })
    .optional(),
  /**
   * The merchant order this delivery is a part of (package 102): one delivery per seller, the
   * same drop-off; dispatch keeps the parts with one courier where the Market says so.
   */
  orderReference: z.string().min(1).max(128).optional(),
  /** Restricted item categories (codes of the Market's list) for the ID and age check. */
  itemCategories: z
    .array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/u))
    .max(10)
    .optional(),
  ...shared,
});

/**
 * The proof the courier offers: the PIN the recipient reads out (the server compares it), or the
 * `photoRef` of a proof photo uploaded for this delivery. Any digit string of 1 to 12 is let
 * through, so a PIN of the wrong length counts as a wrong attempt rather than a 400.
 */
const proof = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pin'), pin: z.string().regex(/^[0-9]{1,12}$/) }),
  z.strictObject({ kind: z.literal('photo'), photoRef: z.uuid() }),
]);

const reason = plainText(z.string().max(500));

/** What a courier reports on its own assignment: never a courier id, which is the actor's. */
export const courierReportBody = z.strictObject({
  type: z.enum([
    'arrived_at_pickup',
    'picked_up',
    'arrived_at_dropoff',
    'delivered',
    'delivery_failed',
    'return_started',
    'returned',
  ]),
  temperatureCelsius: z.number().min(-40).max(60).optional(),
  proof: proof.optional(),
  reason: reason.optional(),
});

/** A dispatcher's step: the courier is the courier's identity account id (a UUID). */
export const dispatchBody = z.strictObject({
  type: z.enum(['dispatch_opened', 'courier_assigned', 'courier_unassigned']),
  courierId: z.uuid().optional(),
  vehicle: z.enum(VEHICLE_TYPES).optional(),
  reason: reason.optional(),
});

/** A cancellation always has a reason. */
export const cancelBody = z.strictObject({ reason: plainText(z.string().min(1).max(500)) });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const queryText = (max: number) => z.string().min(1).max(max);

/** A calendar day, `YYYY-MM-DD`, read in the Market's time zone. */
const day = z
  .string()
  .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)
  .transform((value, ctx) => {
    try {
      return Temporal.PlainDate.from(value, { overflow: 'reject' });
    } catch {
      ctx.addIssue({ code: 'custom', message: 'not a day' });
      return z.NEVER;
    }
  });

/**
 * The operations panel's delivery list query: `status` (comma-separated, each a status),
 * `merchantId`, `courierId`, `attention` (`true`: only the deliveries with an exception or a
 * failure), `before` (the `next` of the previous page) and `limit`. A query
 * value arrives as text; a repeated key arrives as an array and is refused.
 */
export const deliveryListQuery = z.strictObject({
  status: queryText(200)
    .transform((value) => value.split(','))
    .pipe(z.array(z.enum(DELIVERY_STATUSES)).min(1).max(DELIVERY_STATUSES.length))
    .optional(),
  merchantId: queryText(64).regex(UUID).optional(),
  courierId: queryText(64).regex(UUID).optional(),
  attention: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  q: queryText(100).optional(),
  seller: queryText(120).optional(),
  bookedFrom: day.optional(),
  bookedTo: day.optional(),
  scheduledOn: day.optional(),
  before: queryText(36).regex(UUID).optional(),
  /** `newest` (the default) or `oldest` first by booking time; `fee-high` or `fee-low` by fee. */
  order: z.enum(['newest', 'oldest', 'fee-high', 'fee-low']).optional(),
  limit: queryText(3)
    .regex(/^[1-9][0-9]{0,2}$/)
    .transform(Number)
    .pipe(z.number().max(100))
    .optional(),
});

/** The search part of the list query, for the tab counts. */
export const deliveryCountQuery = deliveryListQuery.omit({
  status: true,
  attention: true,
  before: true,
  order: true,
  limit: true,
});

/** An internal note on a delivery's timeline. */
export const noteBody = z.strictObject({ body: plainText(z.string().trim().min(1).max(1000)) });

/** The drop-off fields an admin may change before pickup; at least one. */
export const dropoffEditBody = z
  .strictObject({
    contactName: plainText(z.string().trim().min(1).max(120)).optional(),
    contactPhone: z
      .string()
      .regex(/^\+?[0-9 ]{6,20}$/)
      .optional(),
    notes: plainText(z.string().max(500)).optional(),
    expectedVersion: z.number().int().min(1).optional(),
  })
  .refine(
    (body) =>
      body.contactName !== undefined || body.contactPhone !== undefined || body.notes !== undefined,
    { message: 'change at least one field', path: ['contactName'] },
  );

/** Why a delivery failed at the door, and an optional note. */
export const markFailedBody = z.strictObject({
  reason: z.enum(FAILURE_REASONS),
  note: plainText(z.string().max(300)).optional(),
});

/** Book a copy: on demand, or in a new window. */
export const bookAgainBody = z.strictObject({ window: window.optional() });

/** A credit note on the fee. */
export const creditBody = z.strictObject({
  share: z.enum(CREDIT_SHARES),
  note: plainText(z.string().max(300)).optional(),
});

/** An empty JSON body (a step that takes nothing). */
export const emptyBody = z.strictObject({});

/** Parcel scans of the courier at a stage (package 93). */
export const scansBody = z.strictObject({
  stage: z.enum(['pickup', 'dropoff']),
  scans: z
    .array(
      z.strictObject({
        code: z.string().min(1).max(64),
        method: z.enum(['camera', 'manual']),
        reason: z.string().max(200).optional(),
      }),
    )
    .min(1)
    .max(50),
  point: z
    .strictObject({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
    .optional(),
});

/** A dispatcher's override of a blocked scan guard (package 93). */
export const custodyOverrideBody = z.strictObject({
  stage: z.enum(['pickup', 'dropoff']),
  reason: z.string().min(1).max(200),
});

const isoDate = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u);

/** The courier's ID check at the drop-off (package 102). The birth date is read, never kept. */
export const idCheckBody = z.strictObject({
  outcome: z.enum(['passed', 'refused']),
  method: z.enum(['id-photo', 'id-scan', 'visual']),
  documentType: z.enum(['driver-licence', 'passport', 'proof-of-age', 'other']).optional(),
  dateOfBirth: isoDate.optional(),
  documentLast4: z
    .string()
    .regex(/^[A-Za-z0-9]{4}$/u)
    .optional(),
  documentExpiry: isoDate.optional(),
  refusalReason: z
    .enum([
      'no-id',
      'underage',
      'id-expired',
      'id-mismatch',
      'recipient-absent',
      'recipient-refused',
      'other',
    ])
    .optional(),
  imageId: z.uuid().optional(),
});
