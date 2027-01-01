import { Temporal } from '@mondapac-drive/shared-kernel';
import { AU, markets, ZZ } from '../../../../test/support/delivery-markets';
import { quoteOutlook } from './quote-terms';

const NOW = Temporal.Instant.from('2027-01-04T01:00:00Z');

describe('quoteOutlook (package 109)', () => {
  const terms = {
    validMinutes: 10,
    pickupEtaMinutes: 15,
    averageSpeedKmh: 30,
    dropoffStopMinutes: 5,
  };

  it('gives an on-demand quote its pickup and drop-off ETA and its expiry', () => {
    // 6 km at 30 km/h is 12 minutes of driving.
    expect(quoteOutlook(terms, 'on_demand', 6000, NOW)).toEqual({
      expiresAt: Temporal.Instant.from('2027-01-04T01:10:00Z'),
      pickupEtaMinutes: 15,
      dropoffEtaMinutes: 32,
    });
  });

  it('rounds a part minute of driving up', () => {
    expect(quoteOutlook(terms, 'on_demand', 6001, NOW).dropoffEtaMinutes).toBe(33);
    expect(quoteOutlook(terms, 'on_demand', 0, NOW).dropoffEtaMinutes).toBe(20);
  });

  it('gives a scheduled quote no ETA: its window is the promise', () => {
    expect(quoteOutlook(terms, 'scheduled', 6000, NOW)).toEqual({
      expiresAt: Temporal.Instant.from('2027-01-04T01:10:00Z'),
      pickupEtaMinutes: null,
      dropoffEtaMinutes: null,
    });
  });

  it.each([AU, ZZ])('reads the terms from the %s Market file', (marketId) => {
    const { quoteTerms } = markets.get(marketId);
    const outlook = quoteOutlook(quoteTerms, 'on_demand', 5000, NOW);
    expect(outlook.pickupEtaMinutes).toBe(quoteTerms.pickupEtaMinutes);
    expect(outlook.dropoffEtaMinutes).toBeGreaterThan(quoteTerms.pickupEtaMinutes);
    expect(outlook.expiresAt.epochMilliseconds - NOW.epochMilliseconds).toBe(
      quoteTerms.validMinutes * 60_000,
    );
  });
});
