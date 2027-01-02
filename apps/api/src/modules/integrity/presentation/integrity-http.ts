import { HttpException } from '@nestjs/common';
import type { Result } from '@mondapac-drive/shared-kernel';
import { z, ZodError } from 'zod';
import type { CaseDetail as Detail, CaseRow } from '../application/use-cases/review.use-case';
import type * as Wire from '../contracts/http';
import type { Signal } from '../domain/case';

/** The status of each refusal; any other code is a broken domain rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'access.unauthenticated': 401,
  'access.denied': 403,
  'integrity.case-not-found': 404,
  'integrity.case-state': 409,
  'integrity.conflict': 409,
  'access.unavailable': 503,
});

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

/** The value, or the refusal as its HTTP status with its code (never values). */
export function answer<T>(result: Result<T, { readonly code: string }>): T {
  if (result.ok) return result.value;
  throw fail(STATUS[result.error.code] ?? 422, result.error.code);
}

export const deviceBody = z.strictObject({
  installId: z.string().max(64),
  mockReadings: z.number().int().min(0).max(10_000),
  tampered: z.boolean(),
});

export const casesQuery = z.strictObject({
  status: z.enum(['open', 'decided']).default('open'),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const decisionBody = z.strictObject({
  decision: z.enum(['warn', 'require-photo', 'suspend', 'dismiss']),
  reason: z.string().max(600),
});

export const signalsQuery = z.strictObject({
  days: z.coerce.number().int().min(1).max(30).default(7),
});

export function summaryOf(row: CaseRow): Wire.CaseSummary {
  const { found } = row;
  return {
    caseId: found.id,
    courierId: found.courierId,
    status: found.status,
    score: found.score,
    high: row.high,
    signalCount: found.signalCount,
    openedAt: found.openedAt.toString(),
    lastSignalAt: found.lastSignalAt.toString(),
    decision: found.decision,
    decidedAt: found.decidedAt?.toString() ?? null,
    photoProofUntil: found.photoProofUntil?.toString() ?? null,
  };
}

export function signalViewOf(signal: Signal): Wire.SignalView {
  return {
    signalId: signal.id,
    courierId: signal.courierId,
    kind: signal.kind,
    mode: signal.mode,
    score: signal.score,
    deliveryId: signal.deliveryId,
    evidence: signal.evidence,
    detectedAt: signal.detectedAt.toString(),
  };
}

export function detailOf(detail: Detail): Wire.CaseDetail {
  return {
    ...summaryOf(detail),
    reason: detail.found.reason,
    decidedBy: detail.found.decidedBy,
    signals: detail.signals.map(signalViewOf),
  };
}
