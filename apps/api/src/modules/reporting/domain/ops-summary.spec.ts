import { Temporal } from '@mondapac-drive/shared-kernel';
import {
  acceptedSuggestion,
  OPS_SUMMARY_MAX_CHARS,
  opsSummaryInput,
  type SummarisedReport,
} from './ops-summary';
import type { ReportFigures } from './report';

/** The parts of the input the tests read. */
interface Input {
  readonly current: Record<string, unknown>;
  readonly previous: Record<string, unknown>;
  readonly target: unknown;
  readonly failureReasons: unknown;
  readonly period: Record<string, unknown>;
  readonly areas: unknown[];
}
const parsed = (text: string) => JSON.parse(text) as Input;

const figures = (booked: number): ReportFigures => ({
  booked,
  delivered: booked - 2,
  onTimePercent: 91,
  toPickupMinutes: 14,
  toDropoffMinutes: 22,
  failed: 1,
  failedPercent: 3,
  cancelled: 1,
  coldBookings: 4,
  coldBreaches: 0,
  feesMinor: 123_456,
  feePerDeliveryMinor: 1_234,
  courierCostMinor: 98_765,
  courierCostPerDeliveryMinor: 987,
  courierCostPercent: 71,
});

function report(timezone: string): SummarisedReport {
  return {
    range: '7d',
    serviceAreaCode: null,
    timezone,
    serviceLevel: { onDemandMinutes: 60, onTimeTargetPercent: 95 },
    period: {
      from: Temporal.Instant.from('2026-12-07T00:00:00Z'),
      to: Temporal.Instant.from('2026-12-14T00:00:00Z'),
      previousFrom: Temporal.Instant.from('2026-11-30T00:00:00Z'),
      previousTo: Temporal.Instant.from('2026-12-07T00:00:00Z'),
      bucket: 'day',
      buckets: 7,
      firstDay: Temporal.PlainDate.from('2026-12-07'),
      lastDay: Temporal.PlainDate.from('2026-12-13'),
    },
    current: figures(40),
    previous: figures(30),
    byHour: Array.from({ length: 24 }, () => 1),
    reasons: { failed: [{ reason: 'recipient-not-home', count: 1 }], cancelled: [] },
    areas: Array.from({ length: 25 }, (_, n) => ({
      key: `area-${n}`,
      name: `Seller Name ${n}`,
      booked: 2,
      delivered: 2,
      onTimePercent: 100,
      failedPercent: 0,
      toPickupMinutes: 10,
      feesMinor: 55_555,
    })),
    dispatch: { outcomes: [{ outcome: 'round-1', count: 30 }], offersPerDelivery: 1.4 },
    couriers: {
      activeCouriers: 6,
      deliveriesPerCourier: 6.3,
      busyMinutesPerDelivery: 35,
      busyHours: 22,
    },
  };
}

describe.each([
  ['AU', 'Australia/Brisbane'],
  ['ZZ', 'Etc/GMT-3'],
])('ops summary input in %s', (_code, timezone) => {
  it('carries counts, rates, minutes and reason codes', () => {
    const input = parsed(opsSummaryInput(report(timezone)));
    expect(input.current).toMatchObject({ booked: 40, onTimePercent: 91, coldBreaches: 0 });
    expect(input.previous.booked).toBe(30);
    expect(input.target).toEqual({ onTimePercent: 95, onDemandMinutes: 60 });
    expect(input.failureReasons).toEqual([{ reason: 'recipient-not-home', count: 1 }]);
    expect(input.period).toMatchObject({ firstDay: '2026-12-07', timezone, serviceArea: 'all' });
  });

  it('leaves out every money figure, any seller name and caps areas at 20', () => {
    const text = opsSummaryInput(report(timezone));
    for (const kept of ['123456', '1234', '98765', '987', '55555', 'Seller Name', 'Minor']) {
      expect(text).not.toContain(kept);
    }
    expect(text).not.toContain('courierCost');
    expect(parsed(text).areas).toHaveLength(20);
  });
});

describe('acceptedSuggestion', () => {
  it('trims and keeps plain text with line breaks', () => {
    expect(acceptedSuggestion('  Two late.\r\nOne failed.  ', 100)).toBe('Two late.\nOne failed.');
  });

  it('refuses empty, too long, links and control or format characters (never cuts)', () => {
    expect(acceptedSuggestion('   ', 100)).toBeNull();
    expect(
      acceptedSuggestion('x'.repeat(OPS_SUMMARY_MAX_CHARS + 1), OPS_SUMMARY_MAX_CHARS),
    ).toBeNull();
    expect(acceptedSuggestion('See https://example.com', 100)).toBeNull();
    expect(acceptedSuggestion('See www.example.com', 100)).toBeNull();
    expect(acceptedSuggestion('Bell\u0007', 100)).toBeNull();
    expect(acceptedSuggestion('Right\u202Eto left', 100)).toBeNull();
  });
});
