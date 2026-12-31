import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json' with { type: 'json' };
import { adminNav } from '../nav.ts';
import {
  REPORT_EXPORT,
  REPORT_MONEY,
  REPORT_PAGES,
  REPORT_VIEW,
  REPORTS_GROUP,
  firstReportPage,
  mayExport,
  maySeeCard,
  maySeeReportPage,
  reportMenuKeys,
  reportNavItems,
} from './pages.ts';

const message = (key: string): unknown =>
  key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], messages);

// The roles' report keys as the seed gives them: dispatcher views, operator also sees money.
const dispatcher = [REPORT_VIEW, REPORT_EXPORT];
const operator = [REPORT_VIEW, REPORT_EXPORT, REPORT_MONEY];

describe('Reports pages (package 108, the marketplace Analytics structure)', () => {
  it('lists every built page in the Reports group, with its label, words and intro', () => {
    const items = adminNav.items.filter((item) => item.group === REPORTS_GROUP);
    expect(items.map((item) => item.href)).toEqual(
      REPORT_PAGES.filter((page) => page.ready).map((page) => `/reports/${page.id}`),
    );
    for (const item of reportNavItems()) {
      expect(message(item.labelKey), item.id).toBeTypeOf('string');
      expect(message(item.keywordsKey ?? ''), item.id).toBeTypeOf('string');
    }
    for (const page of REPORT_PAGES) {
      expect(message(`reports.pages.${page.id}.intro`), page.id).toBeTypeOf('string');
    }
  });

  it('opens a page on any one of its cards, and a money card only with both keys', () => {
    expect(maySeeReportPage('service', dispatcher)).toBe(true);
    expect(maySeeReportPage('money', dispatcher)).toBe(false);
    expect(maySeeReportPage('money', operator)).toBe(true);
    // The money key alone is not enough: the card needs the report key too.
    expect(maySeeReportPage('money', [REPORT_MONEY])).toBe(false);
    expect(maySeeCard('couriers', 'workload', dispatcher)).toBe(true);
    expect(maySeeCard('couriers', 'pay-per-delivery', dispatcher)).toBe(false);
    expect(maySeeCard('couriers', 'pay-per-delivery', operator)).toBe(true);
    expect(() => maySeeCard('couriers', 'nope', operator)).toThrow();
  });

  it('shows a menu item to the sessions its page opens for', () => {
    for (const page of REPORT_PAGES) {
      for (const keys of [[], dispatcher, operator]) {
        const menu = reportMenuKeys(page).some((key) => keys.includes(key));
        expect(menu, `${page.id} ${keys.join()}`).toBe(maySeeReportPage(page.id, keys));
      }
    }
  });

  it('offers the CSV file only on pages that have it, to a holder of the export key', () => {
    expect(mayExport('deliveries', dispatcher)).toBe(true);
    expect(mayExport('dispatch', operator)).toBe(false);
    expect(mayExport('deliveries', [REPORT_VIEW])).toBe(false);
  });

  it('sends the bare address to the first page the session may open', () => {
    expect(firstReportPage(dispatcher)).toBe('deliveries');
    expect(firstReportPage([])).toBeNull();
  });
});
