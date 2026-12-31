import { describe, expect, it } from 'vitest';
import {
  CSV_COLUMNS,
  changeOf,
  csvCell,
  csvFileName,
  filterQuery,
  parseReportFilter,
  periodProblem,
  reportCsv,
  reportHref,
  sectionsPart,
  type DailyLines,
  type Figures,
} from './report.ts';

const figures = (over: Partial<Figures> = {}): Figures => ({
  booked: 10,
  delivered: 8,
  onTimePercent: 90,
  toPickupMinutes: 15,
  toDropoffMinutes: 20,
  failed: 1,
  failedPercent: 11.1,
  cancelled: 1,
  coldBookings: 2,
  coldBreaches: 0,
  feesMinor: 15000,
  feePerDeliveryMinor: 1500,
  courierCostMinor: 8000,
  courierCostPerDeliveryMinor: 1000,
  courierCostPercent: 66.7,
  ...over,
});

describe('the report filter', () => {
  it('reads a range, custom dates and an area from the query', () => {
    expect(parseReportFilter({ range: '30d', area: 'north' })).toEqual({
      range: '30d',
      from: null,
      to: null,
      area: 'north',
    });
    expect(parseReportFilter({ range: 'custom', from: '2026-12-01', to: '2026-12-05' })).toEqual({
      range: 'custom',
      from: '2026-12-01',
      to: '2026-12-05',
      area: null,
    });
  });

  it('falls back to 7 days, every area, for anything unreadable', () => {
    expect(parseReportFilter({})).toMatchObject({ range: '7d', area: null });
    expect(parseReportFilter({ range: 'year' }).range).toBe('7d');
    expect(parseReportFilter({ range: 'custom', from: '2026-12-01' }).range).toBe('7d');
    expect(parseReportFilter({ range: 'custom', from: '1/12/2026', to: '2026-12-05' }).range).toBe(
      '7d',
    );
    expect(parseReportFilter({ area: 'north"><script>' }).area).toBeNull();
  });

  it('builds the API query and the page links', () => {
    const custom = parseReportFilter({ range: 'custom', from: '2026-12-01', to: '2026-12-05' });
    expect(filterQuery(custom)).toBe('?range=custom&from=2026-12-01&to=2026-12-05');
    expect(reportHref('/reports/service', custom, { range: '7d' })).toBe(
      '/reports/service?range=7d',
    );
    expect(reportHref('/reports/areas', { ...custom, area: 'north' })).toBe(
      '/reports/areas?range=custom&from=2026-12-01&to=2026-12-05&area=north',
    );
  });

  it('asks the API only for the parts a page reads', () => {
    expect(sectionsPart(['reasons', 'dispatch'])).toBe('&sections=reasons,dispatch');
    expect(sectionsPart([])).toBe('&sections=');
  });

  it('names a custom period it will not ask for: out of order or over 92 days', () => {
    const custom = (from: string, to: string) =>
      periodProblem(parseReportFilter({ range: 'custom', from, to }));
    expect(custom('2026-12-05', '2026-12-01')).toBe('order');
    expect(custom('2026-09-01', '2026-12-12')).toBe('too-long');
    expect(custom('2026-09-12', '2026-12-12')).toBeNull();
    expect(periodProblem(parseReportFilter({ range: '30d' }))).toBeNull();
  });
});

describe('changes against the period before', () => {
  it('counts in percent, rates in points, times in minutes, with the good direction', () => {
    expect(changeOf('booked', figures({ booked: 12 }), figures())).toEqual({
      kind: 'percent',
      amount: 20,
      direction: 'up',
      sentiment: 'good',
    });
    expect(changeOf('failedPercent', figures({ failedPercent: 5 }), figures())).toMatchObject({
      kind: 'points',
      direction: 'down',
      sentiment: 'good',
    });
    expect(
      changeOf(
        'courierCostPerDeliveryMinor',
        figures({ courierCostPerDeliveryMinor: 1200 }),
        figures(),
      ),
    ).toMatchObject({ direction: 'up', sentiment: 'bad' });
    expect(changeOf('toPickupMinutes', figures({ toPickupMinutes: null }), figures())).toEqual({
      kind: 'none',
    });
    expect(changeOf('coldBreaches', figures({ coldBreaches: 2 }), figures())).toEqual({
      kind: 'none',
    });
  });
});

describe('the CSV file', () => {
  const daily: DailyLines = {
    timezone: 'Australia/Brisbane',
    currency: 'AUD',
    money: true,
    period: {
      from: '',
      to: '',
      previousFrom: '',
      previousTo: '',
      bucket: 'day',
      firstDay: '2026-12-06',
      lastDay: '2026-12-12',
    },
    lines: [
      { day: '2026-12-06', serviceAreaCode: 'north', ...figures({ onTimePercent: null }) },
      { day: '2026-12-07', serviceAreaCode: '=cmd', ...figures() },
    ],
  };

  it('has a header and one line per day and area, figures only, CRLF', () => {
    const text = reportCsv(daily);
    const lines = text.split('\r\n');
    expect(lines[0]).toBe(CSV_COLUMNS.map((column) => `"${column}"`).join(','));
    expect(lines[1]).toBe(
      '"2026-12-06","north","10","8","","15","20","1","11.1","1","2","0","15000","8000","66.7","AUD"',
    );
    expect(lines).toHaveLength(4);
    expect(text.endsWith('\r\n')).toBe(true);
  });

  it('leaves the money columns out for a caller without the money key', () => {
    const lines = reportCsv({ ...daily, money: false }).split('\r\n');
    expect(lines[0]).not.toContain('fees_minor_units');
    expect(lines[0]).not.toContain('courier_pay');
    expect(lines[0]).not.toContain('currency');
    expect(lines[1]).toBe('"2026-12-06","north","10","8","","15","20","1","11.1","1","2","0"');
  });

  it('never lets a cell run as a formula', () => {
    expect(csvCell('=cmd')).toBe(`"'=cmd"`);
    expect(csvCell(' =cmd')).toBe(`"' =cmd"`);
    expect(csvCell('\n=cmd')).toBe(`"'\n=cmd"`);
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(-3)).toBe('"-3"');
    expect(reportCsv(daily)).toContain(`"'=cmd"`);
  });

  it('names the file by its dates and area', () => {
    expect(csvFileName(daily, null)).toBe('report-2026-12-06-to-2026-12-12-all-areas.csv');
    expect(csvFileName(daily, 'north')).toBe('report-2026-12-06-to-2026-12-12-north.csv');
  });
});
