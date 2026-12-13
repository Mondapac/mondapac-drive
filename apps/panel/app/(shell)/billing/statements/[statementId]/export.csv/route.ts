import { statementCsv, statementFileName } from '../../../../../../src/billing/csv.ts';
import {
  BILLING_KEYS,
  LINES_ALL_MAX,
  type LinePage,
  type StatementDetail,
} from '../../../../../../src/billing/types.ts';
import { exportZone } from '../../../../../../src/deliveries/zone.ts';
import { UUID } from '../../../../../../src/ops/types.ts';
import { serverGet } from '../../../../../../src/server/server-fetch.ts';
import { readSession } from '../../../../../../src/server/session.ts';

export const dynamic = 'force-dynamic';

const plain = (status: number, text: string): Response =>
  new Response(text, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });

/**
 * A statement's fee lines as a CSV file (package 67), for the marketplace's finance team: every
 * line up to 20,000, times in the Market's zone, amounts as decimals in the currency's digits,
 * and cells guarded against spreadsheet formulas. Without `billing.statement.view` there is no file.
 */
export async function GET(
  _request: Request,
  context: { readonly params: Promise<{ readonly statementId: string }> },
): Promise<Response> {
  const { statementId: rawId } = await context.params;
  if (!UUID.test(rawId)) return plain(404, 'This statement was not found.');
  const statementId = rawId.toLowerCase();
  const read = await readSession();
  if (read.kind === 'signed-out') return plain(401, 'Sign in again to export the statement.');
  if (read.kind !== 'signed-in')
    return plain(503, 'The statement could not be exported. Try again.');
  if (!new Set(read.session.permissionKeys).has(BILLING_KEYS.view)) {
    return plain(403, 'Your role cannot read settlement statements.');
  }
  const [detail, lines] = await Promise.all([
    serverGet<StatementDetail>(`billing/admin/statements/${statementId}`),
    serverGet<LinePage>(`billing/admin/statements/${statementId}/lines?all=true`),
  ]);
  if (detail.kind === 'signed-out' || lines.kind === 'signed-out') {
    return plain(401, 'Sign in again to export the statement.');
  }
  if (detail.kind === 'not-found') return plain(404, 'This statement was not found.');
  if (detail.kind !== 'ok' || lines.kind !== 'ok') {
    return plain(503, 'The statement could not be exported. Try again.');
  }
  // A file that stops short must not look complete: more lines than the API gives is a failure.
  if (lines.body.total > LINES_ALL_MAX || lines.body.lines.length < lines.body.total) {
    return plain(503, 'This statement has more lines than one file holds.');
  }
  return new Response(statementCsv(lines.body.lines, exportZone()), {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${statementFileName(detail.body.period, detail.body.periodStart)}"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
