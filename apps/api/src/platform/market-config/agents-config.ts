import { z } from 'zod';

// The `agents` section of a Market file, owned by the agents module (the agent / marketer hub,
// handoff 56): the commission rates admins may set, how long a verification code lives, and how
// far back an admin may date a shop's referral. Kept in its own file so each module's section
// changes without touching the others.

const bps = z.number().int().min(0).max(10_000);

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
    /** How many days before today a new referral may start (sales already made then count). */
    referralBackdateDays: z.number().int().min(0).max(365),
  })
  .refine((agents) => agents.defaultRateBps <= agents.maxRateBps, {
    message: 'defaultRateBps must not exceed maxRateBps',
    path: ['defaultRateBps'],
  })
  .refine((agents) => agents.codeTtlHours <= agents.codeMaxTtlHours, {
    message: 'codeTtlHours must not exceed codeMaxTtlHours',
    path: ['codeTtlHours'],
  });
