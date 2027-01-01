import { z } from 'zod';
import { APPROVAL_STATUSES } from '../domain/approval';
import { CHARGE_STATUSES } from '../domain/charge';
import { MANUAL_HOLDS, PAYMENT_TERMS } from '../domain/payment-account';

// Request shapes of the payment routes (package 105). Amounts are minor units as decimal text.

const uuid = z.uuid().transform((value) => value.toLowerCase());

/** A positive amount in minor units, as text (at most 15 digits). */
const positiveMinor = z
  .string()
  .regex(/^[1-9][0-9]{0,14}$/)
  .transform((value) => BigInt(value));
/** A limit in minor units, zero or more. */
const minorNotBelowZero = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,14})$/)
  .transform((value) => BigInt(value));

const reason = z.string().trim().min(1).max(500);

export const PATH_ID = z.uuid();

export const accountListQuery = z.strictObject({
  held: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

export const openAccountBody = z.strictObject({ merchantId: uuid });

export const attachMethodBody = z.strictObject({
  sourceToken: z.string().regex(/^[A-Za-z0-9:_-]{8,512}$/),
});

export const creditHoldBody = z
  .strictObject({
    hold: z.enum(MANUAL_HOLDS),
    reason: z.string().trim().max(500).default(''),
  })
  .refine((body) => body.hold === 'none' || body.reason.length > 0, {
    path: ['reason'],
    message: 'a reason is required to hold or release',
  });

export const topUpBody = z.strictObject({ amount: positiveMinor });

export const termsRequestBody = z.strictObject({
  terms: z.enum(PAYMENT_TERMS),
  termsDays: z.number().int().min(0).max(90),
  creditLimit: minorNotBelowZero,
  autoCharge: z.boolean(),
  gateway: z.enum(['stripe', 'square', 'fake']),
  reason,
});

export const chargeListQuery = z.strictObject({
  merchantId: uuid.optional(),
  status: z.enum(CHARGE_STATUSES).optional(),
  overpaid: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

export const markPaidBody = z.strictObject({
  reference: z.string().trim().min(1).max(120),
  reason,
});

export const refundRequestBody = z.strictObject({ amount: positiveMinor, reason });

export const approvalListQuery = z.strictObject({
  status: z.enum(APPROVAL_STATUSES).optional(),
  merchantId: uuid.optional(),
});

export const decisionBody = z.strictObject({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(500).optional(),
});
