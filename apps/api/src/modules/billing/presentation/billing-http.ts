import { HttpException } from '@nestjs/common';
import type { Result } from '@mondapac-drive/shared-kernel';
import { ZodError } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { PAYMENT_STATUS } from './payments-http';
import type { LinePage, StatementDetail } from '../application/use-cases/statements.use-case';
import type { FeeLine } from '../domain/fee-lines';
import { lineDifference, type GstLine, type Statement } from '../domain/statement';
import type {
  GstLine as GstLineBody,
  LineRow,
  StatementDetail as StatementDetailBody,
  StatementLines,
  StatementRow,
} from '../contracts/http';

/** The status of each refusal; any other code is a broken domain rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'statement.not-found': 404,
  'statement.already-issued': 409,
  'statement.version-conflict': 409,
  'statement.bad-period': 422,
  'statement.period-open': 422,
  'statement.earlier-draft-open': 422,
  'statement.mixed-currency': 422,
  ...PAYMENT_STATUS,
  ...ACCESS_DENIED_STATUS,
});

interface Refusal {
  readonly code: string;
  readonly message?: string;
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

export function answer<T>(result: Result<T, Refusal>): T {
  if (result.ok) return result.value;
  const { code, message } = result.error;
  throw fail(STATUS[code] ?? 422, code, message === undefined ? undefined : { message });
}

/** Minor units as decimal text (JSON has no 64-bit integer). */
const minor = (value: bigint): string => value.toString();

export function statementRowBody(statement: Statement): StatementRow {
  return {
    id: statement.id,
    merchantId: statement.merchantId,
    period: statement.period,
    periodStart: statement.periodStart.toString(),
    periodEnd: statement.periodEnd.toString(),
    status: statement.status,
    currency: statement.currency,
    net: minor(statement.net),
    tax: minor(statement.tax),
    gross: minor(statement.gross),
    lineCount: statement.lineCount,
    checkoutTotal: minor(statement.checkoutTotal),
    preparedAt: statement.preparedAt.toString(),
    issuedAt: statement.issuedAt?.toString() ?? null,
  };
}

export function lineBody(line: FeeLine): LineRow {
  const difference = lineDifference(line);
  return {
    id: line.id,
    kind: line.kind,
    deliveryId: line.deliveryId,
    deliveryNumber: line.deliveryNumber,
    externalReference: line.externalReference,
    sellerName: line.sellerName,
    occurredAt: line.occurredAt.toString(),
    amount: minor(line.amount),
    tax: minor(line.tax),
    net: minor(line.amount - line.tax),
    currency: line.currency,
    checkoutFee: line.checkoutFee === null ? null : minor(line.checkoutFee),
    difference: difference === null ? null : minor(difference),
    capped: line.capped,
  };
}

const gstBody = (line: GstLine): GstLineBody => ({
  kind: line.kind,
  count: line.count,
  net: minor(line.net),
  tax: minor(line.tax),
  gross: minor(line.gross),
});

export function statementDetailBody(detail: StatementDetail): StatementDetailBody {
  const { statement, reconciliation, totals } = detail;
  return {
    ...statementRowBody(statement),
    taxLabel: detail.taxLabel,
    gstLines: totals.gstLines.map(gstBody),
    reconciliation: {
      checkoutTotal: minor(reconciliation.checkoutTotal),
      reportedCount: reconciliation.reportedCount,
      unreportedCount: reconciliation.unreportedCount,
      difference: minor(reconciliation.difference),
      mismatches: reconciliation.mismatches.map(lineBody),
    },
    credits: {
      count: totals.credits.count,
      total: minor(totals.credits.total),
      capped: totals.credits.capped,
    },
    periodEnded: detail.periodEnded,
    version: statement.version,
  };
}

export function linePageBody(page: LinePage): StatementLines {
  return {
    lines: page.lines.map(lineBody),
    total: page.total,
    page: page.page,
    pageSize: page.pageSize,
  };
}
