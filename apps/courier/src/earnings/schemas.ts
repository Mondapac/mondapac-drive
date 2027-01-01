import { z } from 'zod';
import { money } from '../api/schemas';

// The payouts API of cash out now, statements and a delivery's pay (handoff 97), parsed at the
// edge like every answer. Objects are not strict: the API may add fields.

/** Why no cash-out is possible now (payouts domain `InstantRefusal`). */
export const INSTANT_REFUSALS = [
  'off',
  'shadow',
  'closed-hours',
  'not-eligible',
  'run-in-progress',
  'below-minimum',
  'above-maximum',
  'over-available',
  'daily-cap',
  'daily-count',
  'fee-too-high',
] as const;
export type InstantRefusal = (typeof INSTANT_REFUSALS)[number];

/** A cash-out as its courier sees it. A status the app does not know yet still parses. */
export const instantPayout = z.object({
  id: z.string().min(1),
  gross: money,
  fee: money,
  net: money,
  status: z.string().min(1),
  requestedAt: z.iso.datetime({ offset: true }),
});
export type InstantPayout = z.infer<typeof instantPayout>;

/** `GET /payouts/courier/me/instant`. */
export const instantOverview = z.object({
  quote: z.object({
    state: z.enum(['off', 'shadow', 'on']),
    available: money,
    fee: money,
    net: money,
    minimum: money,
    maximum: money,
    remainingToday: money,
    remainingCount: z.number().int().nonnegative(),
    // An unknown reason still refuses: the app then shows the general message.
    refusal: z.string().optional(),
    holdReason: z.string().optional(),
  }),
  recent: z.array(instantPayout),
});
export type InstantOverview = z.infer<typeof instantOverview>;

/** `POST /payouts/courier/me/instant`. */
export const requestedInstant = z.object({ recorded: z.boolean(), payout: instantPayout });
export type RequestedInstant = z.infer<typeof requestedInstant>;

export const STATEMENT_PERIODS = ['week', 'year'] as const;
export type StatementPeriod = (typeof STATEMENT_PERIODS)[number];

/** `GET /payouts/courier/me/statements?period=...` as JSON. */
export const courierStatement = z.object({
  period: z.object({
    kind: z.enum(STATEMENT_PERIODS),
    firstDay: z.iso.date(),
    lastDay: z.iso.date(),
  }),
  view: z.enum(['contractor', 'employee']),
  currency: z.string(),
  deliveries: z.number().int().nonnegative(),
  totals: z.object({
    deliveryPay: money,
    tips: money,
    adjustments: money,
    reversed: money,
    gross: money,
    tax: money,
    fees: money,
    paidOut: money,
  }),
  deliveryLines: z.array(
    z.object({
      deliveryId: z.string().min(1),
      deliveredAt: z.iso.datetime({ offset: true }),
      total: money,
    }),
  ),
  months: z.array(
    z.object({ month: z.string(), gross: money, tax: money, deliveries: z.number().int() }),
  ),
  truncated: z.boolean(),
});
export type CourierStatement = z.infer<typeof courierStatement>;

/** `GET /payouts/courier/me/deliveries/:id/pay`. */
export const deliveryPay = z.object({
  deliveryId: z.string().min(1),
  deliveredAt: z.iso.datetime({ offset: true }),
  distanceMetres: z.number().int().nonnegative(),
  paidWaitingMinutes: z.number().int().nonnegative(),
  parts: z.object({
    base: money,
    distance: money,
    coldChain: money,
    waiting: money,
    boost: money,
  }),
  earning: money,
  tax: money,
  tip: money,
  reversed: money,
  total: money,
});
export type DeliveryPay = z.infer<typeof deliveryPay>;

/** An offer's pay part by part, before accepting (dispatch's `earningsBreakdown`). */
export const offerPayBreakdown = z.object({
  base: money,
  distance: money,
  coldChain: money,
  boost: money,
  tax: money,
});
export type OfferPayBreakdown = z.infer<typeof offerPayBreakdown>;
