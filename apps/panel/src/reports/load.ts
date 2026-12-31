import 'server-only';
import { serverGet } from '../server/server-fetch.ts';
import { REPORT_EXPORT, REPORT_MONEY, REPORT_VIEW } from './pages.ts';
import {
  filterQuery,
  sectionsPart,
  type DailyLines,
  type Report,
  type ReportFilter,
  type ReportSection,
} from './report.ts';

export { REPORT_EXPORT, REPORT_MONEY, REPORT_VIEW };

/** `&money=include` for a holder of the money key: the API refuses it to anyone else. */
const moneyPart = (keys: ReadonlySet<string>) => (keys.has(REPORT_MONEY) ? '&money=include' : '');

export type Loaded<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'not-allowed' };

async function load<T>(keys: ReadonlySet<string>, key: string, path: string): Promise<Loaded<T>> {
  if (!keys.has(key)) return { kind: 'not-allowed' };
  const result = await serverGet<T>(path);
  if (result.kind === 'ok') return { kind: 'ok', value: result.body };
  if (result.kind === 'signed-out') return { kind: 'signed-out' };
  return { kind: 'failed' };
}

/** The report of a filter with only the parts a page reads (`reporting.report.view`). */
export function loadReport(
  keys: ReadonlySet<string>,
  filter: ReportFilter,
  sections: readonly ReportSection[],
) {
  return load<Report>(
    keys,
    REPORT_VIEW,
    `reporting/admin/report${filterQuery(filter)}${sectionsPart(sections)}${moneyPart(keys)}`,
  );
}

/** The report's figures by day and area, for the CSV file (`reporting.report.export`). */
export function loadDailyLines(keys: ReadonlySet<string>, filter: ReportFilter) {
  return load<DailyLines>(
    keys,
    REPORT_EXPORT,
    `reporting/admin/report/daily${filterQuery(filter)}${moneyPart(keys)}`,
  );
}
