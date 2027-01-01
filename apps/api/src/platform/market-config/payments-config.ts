import { z } from 'zod';

// The `payments` section of a Market file (package 105): how merchants pay Drive. Every leaf is
// a panel setting (Settings > Payments, two admins: it moves money); the file holds the
// defaults. Which gateways the deployment can reach is in its environment; secrets never here.

const whole = (min: number, max: number) => z.number().int().min(min).max(max);
/** Minor units of the Market's currency. */
const minor = whole(0, 100_000_000);
const mode = z.enum(['off', 'shadow', 'on']);

export const paymentsSchema = z
  .strictObject({
    /** The gateways merchants of this Market may pay through, the first being the default. */
    gateways: z.array(z.enum(['stripe', 'square', 'fake'])).max(3),
    /** The kinds of method merchants may save (a gateway offers only those it supports). */
    methods: z
      .array(z.enum(['card', 'becs']))
      .min(1)
      .max(2),
    /** A new merchant account's terms: pay ahead into a wallet, or pay statements after. */
    defaultTerms: z.enum(['prepaid', 'postpaid']),
    /** Days a postpaid statement is due after it is issued. */
    termsDays: whole(0, 90),
    /**
     * Automatic charge of issued statements with the saved default method. `shadow` records
     * the charge it would make and sends nothing.
     */
    autoCharge: mode,
    /** Days after the statement is issued that its charge is first tried. */
    chargeDelayDays: whole(0, 30),
    /** Days after a failed try that the next one is made; empty: one try only. */
    retryDays: z.array(whole(1, 30)).max(6),
    /** A new account's credit limit: postpaid exposure, or how far a wallet may go below zero. */
    creditLimit: minor,
    /** Stopping new bookings of a merchant over its limit or overdue. `shadow` only records it. */
    creditHold: mode,
    /** Days past due before an unpaid statement holds the merchant's credit. */
    overdueGraceDays: whole(0, 60),
    /** Wallet top-ups: the smallest and largest one an admin may take. */
    topUp: z.strictObject({ min: minor, max: minor }),
    /**
     * Automatic top-up of a prepaid wallet: when the balance falls below `below`, `amount` is
     * charged to the default method. 0 turns it off.
     */
    autoTopUp: z.strictObject({ below: minor, amount: minor }),
    /** Days after a charge that it may still be refunded. */
    refundDays: whole(0, 365),
    /**
     * Where the gateway's page sends a merchant back after adding a method, and after giving
     * up (file only: a deployment's addresses, not a panel setting). `{merchantId}` is replaced.
     */
    setupReturnUrl: z.url({ protocol: /^https$/ }).max(500),
    setupCancelUrl: z.url({ protocol: /^https$/ }).max(500),
  })
  .refine((payments) => payments.topUp.min <= payments.topUp.max, {
    path: ['topUp', 'min'],
    message: 'must not be more than topUp.max',
  })
  .refine((payments) => new Set(payments.gateways).size === payments.gateways.length, {
    path: ['gateways'],
    message: 'must not repeat a gateway',
  })
  .refine((payments) => new Set(payments.methods).size === payments.methods.length, {
    path: ['methods'],
    message: 'must not repeat a method',
  })
  .refine(
    (payments) =>
      payments.autoTopUp.amount === 0 || payments.autoTopUp.amount >= payments.topUp.min,
    { path: ['autoTopUp', 'amount'], message: 'must be 0 or at least topUp.min' },
  );

export type PaymentsMarketConfig = z.infer<typeof paymentsSchema>;
