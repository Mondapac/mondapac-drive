import type { IconName, NavItem } from '@mondapac-drive/ui';
import type { ReportSection } from './report.ts';

// The pages of the Reports group (package 108), on the marketplace admin's Analytics structure
// (Mondapac/mondapac-marketplace-platform `apps/admin/src/analytics/pages.ts`, commit 0f2a31c8):
// one page for each topic, and the one list the menu, the command palette and each page's own
// server check read, so the three always agree. A page opens when at least one of its cards would
// show; each card keeps its own keys, which the API checks again. A page that is not built yet is
// `ready: false` and is nowhere in the panel: the PR that builds it changes that one word.

export const REPORT_VIEW = 'reporting.report.view';
export const REPORT_EXPORT = 'reporting.report.export';
export const REPORT_MONEY = 'reporting.money.view';

export type ReportPageId =
  'deliveries' | 'service' | 'dispatch' | 'couriers' | 'areas' | 'sellers' | 'money';

/** What opens a card: one key, or keys that are only enough together. */
export type CardRule = string | { readonly allOf: readonly string[] };

export interface ReportPage {
  readonly id: ReportPageId;
  readonly icon: IconName;
  /** What opens each card of the page, by card. */
  readonly cards: Readonly<Record<string, CardRule>>;
  /** The parts of the API's report the page reads (`sections=`); the KPI figures always come. */
  readonly sections: readonly ReportSection[];
  /** Whether the page offers the CSV file of figures by day and service area. */
  readonly export: boolean;
  readonly ready: boolean;
}

export const REPORTS_GROUP = 'reports';

const view = REPORT_VIEW;
const money = { allOf: [REPORT_VIEW, REPORT_MONEY] } as const;

/** In menu order. */
export const REPORT_PAGES: readonly ReportPage[] = [
  {
    id: 'deliveries',
    icon: 'package',
    cards: { booked: view, 'by-period': view, 'by-hour': view },
    sections: ['series', 'by-hour'],
    export: true,
    ready: true,
  },
  {
    id: 'service',
    icon: 'clock',
    cards: {
      'on-time': view,
      'to-pickup': view,
      'to-dropoff': view,
      failed: view,
      'cold-breaches': view,
      'on-time-chart': view,
      reasons: view,
    },
    sections: ['series', 'reasons'],
    export: true,
    ready: true,
  },
  {
    id: 'dispatch',
    icon: 'clipboard',
    cards: { outcomes: view },
    sections: ['dispatch'],
    export: false,
    ready: true,
  },
  {
    id: 'couriers',
    icon: 'users',
    cards: { workload: view, 'pay-per-delivery': money },
    sections: ['couriers'],
    export: false,
    ready: true,
  },
  {
    id: 'areas',
    icon: 'map-pin',
    cards: { table: view },
    sections: ['areas'],
    export: true,
    ready: true,
  },
  {
    id: 'sellers',
    icon: 'store',
    cards: { table: view },
    sections: ['sellers'],
    export: false,
    ready: true,
  },
  {
    id: 'money',
    icon: 'wallet',
    cards: { 'fee-per-delivery': money, 'pay-per-delivery': money, totals: money },
    sections: [],
    export: true,
    ready: true,
  },
];

export const isReportPageId = (value: string): value is ReportPageId =>
  REPORT_PAGES.some((page) => page.id === value);

export function reportPage(id: ReportPageId): ReportPage {
  const page = REPORT_PAGES.find((candidate) => candidate.id === id);
  if (page === undefined) throw new Error(`No Reports page ${id}`);
  return page;
}

/** The id of a page's menu item. */
export const reportNavId = (id: ReportPageId): string => `reports-${id}`;

/** The address of a page, without a filter. */
export const reportPagePath = (id: ReportPageId): string => `/reports/${id}`;

const keysOf = (rule: CardRule): readonly string[] =>
  typeof rule === 'string' ? [rule] : rule.allOf;

/** Whether the session sees this card of the page: the rule the API checks again. */
export function maySeeCard(
  id: ReportPageId,
  card: string,
  permissionKeys: ReadonlySet<string> | readonly string[],
): boolean {
  const rule = reportPage(id).cards[card];
  if (rule === undefined) throw new Error(`No card ${card} on Reports page ${id}`);
  const held = new Set(permissionKeys);
  return keysOf(rule).every((key) => held.has(key));
}

/** Whether the session sees at least one card of the page. The page asks this on the server. */
export const maySeeReportPage = (
  id: ReportPageId,
  permissionKeys: ReadonlySet<string> | readonly string[],
): boolean =>
  Object.keys(reportPage(id).cards).some((card) => maySeeCard(id, card, permissionKeys));

/** Whether the session may download the page's CSV file. */
export const mayExport = (
  id: ReportPageId,
  permissionKeys: ReadonlySet<string> | readonly string[],
): boolean => reportPage(id).export && new Set(permissionKeys).has(REPORT_EXPORT);

/**
 * The keys of a page's menu item. The panel's menu knows only "any one of" (`anyOf`), so a card
 * that needs keys together is represented by its last key, the one that narrows it (money). The
 * page's own server check ({@link maySeeReportPage}) stays the exact rule.
 */
export function reportMenuKeys(page: ReportPage): readonly string[] {
  return [...new Set(Object.values(page.cards).map((rule) => keysOf(rule).at(-1) ?? REPORT_VIEW))];
}

/** The first built page the session may open, for the bare `/reports` address. */
export const firstReportPage = (
  permissionKeys: ReadonlySet<string> | readonly string[],
): ReportPageId | null =>
  REPORT_PAGES.find((page) => page.ready && maySeeReportPage(page.id, permissionKeys))?.id ?? null;

/** The menu items of the pages that are built, in menu order. */
export const reportNavItems = (pages: readonly ReportPage[] = REPORT_PAGES): readonly NavItem[] =>
  pages
    .filter((page) => page.ready)
    .map((page) => ({
      id: reportNavId(page.id),
      icon: page.icon,
      labelKey: `nav.reports-pages.${page.id}`,
      keywordsKey: `nav.reports-keywords.${page.id}`,
      href: reportPagePath(page.id),
      group: REPORTS_GROUP,
      anyOf: reportMenuKeys(page),
    }));
