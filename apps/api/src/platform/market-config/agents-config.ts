import { z } from 'zod';

// The `agents` section of a Market file, owned by the agents module (the agent hub, handoff 56,
// repurposed for driver recruiting on 2026-12-13): the commission rates admins may set, how long
// a verification code lives, when a recruited driver qualifies and for how long they earn the
// agent commission, the hub's write limits, and the agents' Stripe Connect onboarding. Kept in
// its own file so each module's section changes without touching the others.

const bps = z.number().int().min(0).max(10_000);
const httpsUrl = z
  .url({ protocol: /^https$/ })
  .max(500)
  .refine((value) => !/[?#]/.test(value), 'must have no query or fragment');

export const agentsSchema = z
  .strictObject({
    /** The rate a new agent starts with when its code names none (500 = 5 %). */
    defaultRateBps: bps,
    /** The highest rate an admin may set (a bound against a typo, not a policy). */
    maxRateBps: bps,
    /** How long a verification code lives when the admin names no lifetime, in hours. */
    codeTtlHours: z.number().int().min(1).max(720),
    /** The longest lifetime an admin may give a code, in hours (at most 30 days). */
    codeMaxTtlHours: z.number().int().min(1).max(720),
    /** The paid delivery that reaches this count qualifies a recruited driver (10 for AU). */
    qualifyingDeliveries: z.number().int().min(1).max(1000),
    /** How many calendar months after qualifying the driver's deliveries earn commission. */
    commissionMonths: z.number().int().min(1).max(60),
    /** Threads, messages and flags one account may post in 10 minutes. */
    messagesPer10Minutes: z.number().int().min(1).max(1000),
    /** Referral codes one courier may try in an hour. */
    referralAttemptsPerHour: z.number().int().min(1).max(100),
    /** The country of an agent's Stripe Connect Express account (ISO 3166-1 alpha-2). */
    payoutAccountCountry: z.string().regex(/^[A-Z]{2}$/),
    /** Where Stripe's onboarding sends the agent back, and where an expired link goes. */
    payoutReturnUrl: httpsUrl,
    payoutRefreshUrl: httpsUrl,
  })
  .refine((agents) => agents.defaultRateBps <= agents.maxRateBps, {
    message: 'defaultRateBps must not exceed maxRateBps',
    path: ['defaultRateBps'],
  })
  .refine((agents) => agents.codeTtlHours <= agents.codeMaxTtlHours, {
    message: 'codeTtlHours must not exceed codeMaxTtlHours',
    path: ['codeTtlHours'],
  });
