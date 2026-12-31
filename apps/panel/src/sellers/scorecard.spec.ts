import { describe, expect, it } from 'vitest';
import {
  csvCell,
  minutesOf,
  parseScorecardQuery,
  scorecardApiPath,
  scorecardCsv,
  scorecardFileName,
  scorecardHref,
  type Scorecard,
  type SellerScore,
} from './scorecard.ts';

const score = (overrides: Partial<SellerScore> = {}): SellerScore => ({
  sellerKey: 'grill house',
  name: 'Grill House',
  deliveries: 4,
  pickups: 3,
  readySignals: 2,
  prepMeasured: 2,
  prepOnTime: 1,
  prepOnTimePercent: 50,
  avgPrepMinutes: 14,
  avgPromisedMinutes: 12,
  avgWaitSeconds: 330,
  notReady: 1,
  notReadyPercent: 33,
  waitBeforeReadySeconds: 120,
  coldBreachesAtPickup: 0,
  sellerFaultChargeMinor: 250,
  pickupChargeMinor: 400,
  currency: 'AUD',
  pickupRating: null,
  targets: { prepOnTime: 'misses', notReady: 'misses', wait: 'meets' },
  ...overrides,
});

describe('seller scorecard query (package 101)', () => {
  it('reads the period and seller from the URL, falling back to this week', () => {
    expect(parseScorecardQuery({})).toEqual({ period: 'week', seller: null });
    expect(parseScorecardQuery({ period: '90', seller: ' Grill House ' })).toEqual({
      period: '90',
      seller: 'grill house',
    });
    expect(parseScorecardQuery({ period: 'year', seller: 'a\u0000b' })).toEqual({
      period: 'week',
      seller: null,
    });
  });

  it('builds the page, file and API paths', () => {
    expect(scorecardHref({ period: 'week', seller: null })).toBe('/seller-scorecard');
    expect(scorecardHref({ period: 'last-week', seller: 'grill house' }, '/export.csv')).toBe(
      '/seller-scorecard/export.csv?period=last-week&seller=grill+house',
    );
    expect(scorecardApiPath({ period: 'week', seller: null })).toBe(
      'delivery/admin/seller-scorecards',
    );
    expect(scorecardApiPath({ period: 'last-week', seller: null })).toBe(
      'delivery/admin/seller-scorecards?weeksAgo=1',
    );
    expect(scorecardApiPath({ period: '30', seller: 'x' })).toBe(
      'delivery/admin/seller-scorecards?days=30&seller=x',
    );
  });
});

describe('seller scorecard CSV', () => {
  it('writes the API columns, minutes rounded, money in minor units', () => {
    const lines = scorecardCsv([score()]).split('\r\n');
    expect(lines[0]).toBe(
      'seller,deliveries,pickups,ready_signals,prep_on_time_percent,avg_prep_minutes,' +
        'avg_promised_minutes,avg_wait_minutes,not_ready,not_ready_percent,' +
        'wait_before_ready_minutes,cold_breaches_at_pickup,seller_fault_waiting_charge_minor,' +
        'pickup_waiting_charge_minor,currency,pickup_rating',
    );
    expect(lines[1]).toBe('Grill House,4,3,2,50,14,12,6,1,33,2,0,250,400,AUD,');
    expect(minutesOf(null)).toBeNull();
  });

  it('guards a seller name against spreadsheet formulas', () => {
    expect(scorecardCsv([score({ name: '=HYPERLINK("x")' })]).split('\r\n')[1]).toMatch(
      /^"'=HYPERLINK\(""x""\)",/u,
    );
    expect(csvCell(-3)).toBe('-3');
  });

  it('names the file after the period', () => {
    const card = {
      period: { from: '', to: '', firstDay: '2026-11-09', lastDay: '2026-11-15' },
    } as unknown as Scorecard;
    expect(scorecardFileName(card)).toBe('seller-scorecard-2026-11-09-2026-11-15.csv');
  });
});
