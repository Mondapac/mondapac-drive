import { z } from 'zod';
import { EVIDENCE_KINDS } from '../domain/evidence';
import { INCIDENT_STATUSES, INCIDENT_TYPES, MAX_TEXT } from '../domain/incident';
import { MAX_PAGE_SIZE, REPORT_DAYS } from '../application/use-cases/view-incidents.use-case';

/** The id of an incident or delivery in a path or body. */
export const ID = z.uuid().transform((value) => value.toLowerCase());

const text = (max: number) =>
  z
    .string()
    .min(1)
    .max(max * 2);
const version = z.number().int().min(1).max(1_000_000);
/** Minor units as decimal text (JSON has no 64-bit integer), at most 1,000,000.00. */
const minor = (signed: boolean) =>
  z
    .string()
    .regex(signed ? /^-?[1-9][0-9]{0,8}$/ : /^[1-9][0-9]{0,8}$/)
    .transform((value) => BigInt(value));
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,100}$/;

const queryNumber = (max: number) =>
  z
    .string()
    .regex(/^[1-9][0-9]{0,6}$/)
    .transform(Number)
    .pipe(z.number().max(max));

export const listQuery = z.strictObject({
  status: z.enum(INCIDENT_STATUSES).optional(),
  type: z.enum(INCIDENT_TYPES).optional(),
  overdue: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  deliveryId: ID.optional(),
  owner: z.union([z.literal('me'), ID]).optional(),
  page: queryNumber(100_000).optional(),
  pageSize: queryNumber(MAX_PAGE_SIZE).optional(),
});

export const ownListQuery = z.strictObject({
  page: queryNumber(100_000).optional(),
  pageSize: queryNumber(MAX_PAGE_SIZE).optional(),
});

export const reportBody = z.strictObject({
  type: z.enum(INCIDENT_TYPES),
  summary: text(MAX_TEXT),
  deliveryId: ID.optional(),
});

/** The courier app and merchants send an idempotency key so a retry reports once. */
export const outsideReportBody = reportBody.extend({
  idempotencyKey: z.string().regex(IDEMPOTENCY_KEY),
});

/** Taking an incident makes the caller its owner (Hassan L5: no account id from the body). */
export const assignBody = z.strictObject({ expectedVersion: version });
export const noteBody = z.strictObject({ expectedVersion: version, note: text(MAX_TEXT) });
export const evidenceBody = z.strictObject({
  expectedVersion: version,
  kind: z.enum(EVIDENCE_KINDS),
  reference: z.string().max(300).optional(),
  note: z.string().max(1000).optional(),
});
export const creditBody = z.strictObject({
  expectedVersion: version,
  note: text(MAX_TEXT),
  amount: minor(false),
});
export const decisionBody = z.strictObject({
  expectedVersion: version,
  approve: z.boolean(),
  note: z
    .string()
    .max(MAX_TEXT * 2)
    .optional(),
});
export const versionBody = z.strictObject({ expectedVersion: version });
export const adjustmentBody = z.strictObject({
  expectedVersion: version,
  amount: minor(true),
  note: text(MAX_TEXT),
});
export const reportQuery = z.strictObject({
  days: z
    .enum(REPORT_DAYS.map(String) as [string, ...string[]])
    .transform((value) => Number(value) as (typeof REPORT_DAYS)[number])
    .optional(),
});
