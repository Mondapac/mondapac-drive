import { loadDailyLines, REPORT_EXPORT } from '../../../../src/reports/load.ts';
import {
  csvFileName,
  parseReportFilter,
  periodProblem,
  reportCsv,
} from '../../../../src/reports/report.ts';
import { readSession } from '../../../../src/server/session.ts';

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
 * The report's figures as a CSV file (package 71): one line per local day and service area, for
 * the same range and area as the page. Figures only: no recipient, courier or seller is named.
 * Signed-out visitors and sessions without `reporting.report.export` get no file.
 */
export async function GET(request: Request): Promise<Response> {
  const read = await readSession();
  if (read.kind === 'signed-out') return plain(401, 'Sign in again to export the report.');
  if (read.kind !== 'signed-in') return plain(503, 'The report could not be exported. Try again.');
  const keys = new Set(read.session.permissionKeys);
  if (!keys.has(REPORT_EXPORT)) return plain(403, 'Your role cannot export reports.');
  const filter = parseReportFilter(Object.fromEntries(new URL(request.url).searchParams));
  if (periodProblem(filter) !== null) return plain(400, 'Pick a period of at most 92 days.');
  const daily = await loadDailyLines(keys, filter);
  if (daily.kind === 'signed-out') return plain(401, 'Sign in again to export the report.');
  if (daily.kind !== 'ok') return plain(503, 'The report could not be exported. Try again.');
  return new Response(reportCsv(daily.value), {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${csvFileName(daily.value, filter.area)}"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
