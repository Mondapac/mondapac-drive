import { z } from 'zod';

const AREA = /^[A-Za-z0-9_-]{1,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/;
const MINOR = /^[1-9]\d{0,11}$/;

const minor = z.string().regex(MINOR);
const count = z.number().int().min(1).max(10_000);

const rule = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('peak'), perDelivery: minor }),
  z.strictObject({ kind: z.literal('challenge'), deliveries: count, reward: minor }),
  z.strictObject({ kind: z.literal('streak'), days: count, minPerDay: count, reward: minor }),
  z.strictObject({ kind: z.literal('guarantee'), hourly: minor, minDeliveries: count }),
  z.strictObject({
    kind: z.literal('referral'),
    deliveries: count,
    withinDays: count,
    reward: minor,
  }),
]);

/** `POST /incentives/admin/campaigns`. */
export const newCampaignBody = z.strictObject({
  name: z.string().min(1).max(200),
  rule,
  schedule: z.strictObject({
    from: z.string().regex(DATE),
    to: z.string().regex(DATE),
    dailyFrom: z.string().regex(CLOCK).nullable(),
    dailyTo: z.string().regex(CLOCK).nullable(),
    weekdays: z.array(z.number().int().min(1).max(7)).max(7),
  }),
  areas: z.array(z.string().regex(AREA)).max(50),
  budget: minor,
});

/** `POST .../reject` and `.../cancel`; approve takes an empty object. */
export const noteBody = z.strictObject({ note: z.string().max(200).optional() }).default({});

export const CAMPAIGN_STATUSES = [
  'pending',
  'scheduled',
  'active',
  'ended',
  'exhausted',
  'rejected',
  'cancelled',
] as const;

export const listQuery = z.object({
  status: z.enum(CAMPAIGN_STATUSES).optional(),
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const pageQuery = z.object({
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const reportQuery = z.object({
  from: z.string().regex(DATE).optional(),
  to: z.string().regex(DATE).optional(),
});
