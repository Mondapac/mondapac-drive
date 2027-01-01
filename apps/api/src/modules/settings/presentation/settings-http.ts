import { HttpException } from '@nestjs/common';
import { parseId, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { z, ZodError } from 'zod';
import type { SectionPage } from '../application/use-cases/settings.use-case';
import type * as Wire from '../contracts/http';
import type { SettingChange } from '../domain/change';

/** The status of each refusal; any other code is a broken domain rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'access.unauthenticated': 401,
  'access.denied': 403,
  'settings.same-admin': 403,
  'settings.not-proposer': 403,
  'settings.change-not-found': 404,
  'settings.conflict': 409,
  'settings.change-state': 409,
  'settings.change-pending': 409,
  'settings.invalid-value': 422,
  'settings.effective-in-past': 422,
  'settings.effective-too-far': 422,
  'access.unavailable': 503,
  'settings.ai-status-unavailable': 503,
});

interface Refusal {
  readonly code: string;
  readonly message?: string;
  readonly [detail: string]: unknown;
}

export function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** Parses a body or query with zod; a refusal names the fields and issues, never the values. */
export function parsed<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ZodError) {
      throw fail(400, 'validation.failed', {
        fields: error.issues
          .slice(0, 10)
          .map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      });
    }
    throw error;
  }
}

/**
 * The value, or the refusal as its HTTP status with the code and its details: the issues of
 * an invalid value (`path: message`, never the value), never the message.
 */
export function answer<T>(result: Result<T, Refusal>): T {
  if (result.ok) return result.value;
  const { code, issues } = result.error;
  throw fail(STATUS[code] ?? 422, code, Array.isArray(issues) ? { issues } : undefined);
}

/** A path id, or 404 (a malformed id names nothing). */
export function pathId(value: string): Id<'SettingChange'> {
  const parsedId = parseId(value);
  if (!parsedId.ok) throw fail(404, 'settings.change-not-found');
  return parsedId.value as Id<'SettingChange'>;
}

// --- bodies and queries: the shape only; the use cases check the values -------------------

const note = z.string().max(400).nullable().optional();

/** The assistant section holds the help articles (package 103), so it may be larger. */
const maxValuesBytes = (section: string): number => (section === 'assistant' ? 60_000 : 16_000);

/** At most 64 leaves, each a scalar or (operating hours) one object of bounded size. */
export const proposeBody = z
  .strictObject({
    section: z.string().max(32),
    values: z
      .record(z.string().max(120), z.unknown())
      .nullable()
      .refine((values) => values === null || Object.keys(values).length <= 64, 'too many values'),
    effectiveFrom: z.string().max(40).nullable().optional(),
    note,
  })
  .refine(
    ({ section, values }) =>
      values === null ||
      (section === 'assistant'
        ? Buffer.byteLength(JSON.stringify(values))
        : JSON.stringify(values).length) <= maxValuesBytes(section),
    { path: ['values'], message: 'values are too large' },
  );

export const decideBody = z.strictObject({ note });

export const changesQuery = z.strictObject({
  status: z.string().max(20).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** Drops the keys whose value is undefined. */
export function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

// --- responses ---------------------------------------------------------------------------

export function changeBody(change: SettingChange): Wire.SettingChange {
  return {
    id: change.id,
    section: change.section,
    values: change.values,
    effectiveFrom: change.effectiveFrom.toString(),
    status: change.status,
    note: change.note,
    proposedBy: change.proposedBy,
    proposedAt: change.proposedAt.toString(),
    decidedBy: change.decidedBy,
    decidedAt: change.decidedAt?.toString() ?? null,
    decisionNote: change.decisionNote,
  };
}

export function pageBody(page: SectionPage): Wire.SectionPage {
  return {
    section: page.section,
    category: page.category,
    needsApproval: page.needsApproval,
    leaves: page.leaves,
    context: page.context,
    inForce: page.inForce === null ? null : changeBody(page.inForce),
    scheduled: page.scheduled.map(changeBody),
    pending: page.pending === null ? null : changeBody(page.pending),
    history: page.history.map(changeBody),
  };
}
