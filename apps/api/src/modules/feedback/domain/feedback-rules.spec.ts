import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
  testMarketId,
} from '../../../../test/support/test-config';
import { ConfigFeedbackSettings } from '../infrastructure/feedback-adapters';
import { FeedbackDomainError } from './errors';
import {
  changePreference,
  cleanText,
  closeReview,
  newTip,
  pageLanguage,
  phaseOf,
  proofPhotoOpen,
  rate,
  reportProblem,
  requestKindFor,
  requestWindow,
  summarize,
  tipOpen,
  windowsFor,
  type DeliveryFacts,
} from './feedback';
import type { FeedbackSettings } from './settings';

// The feedback rules of handoff 95 on both Markets: every threshold comes from the Market's
// `trackingPage` section, so each test reads it instead of repeating a number.

const provider = new ConfigFeedbackSettings(
  new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS)),
);
const NOW = Temporal.Instant.from('2027-01-05T02:00:00Z');

const facts = (over: Partial<DeliveryFacts> = {}): DeliveryFacts => ({
  deliveryId: 'd1',
  status: 'DELIVERED',
  merchantId: 'm1',
  courierId: 'c1',
  currentCourierId: 'c1',
  sellerName: ' Halal Butcher ',
  pickedUpAt: NOW.subtract({ hours: 2 }),
  deliveredAt: NOW.subtract({ hours: 1 }),
  endedAt: NOW.subtract({ hours: 1 }),
  currency: 'XXX',
  recipientLanguage: null,
  ...over,
});
const running = (status = 'EN_ROUTE_TO_DROPOFF') =>
  facts({ status, deliveredAt: null, endedAt: null });

const codeOf = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    if (error instanceof FeedbackDomainError) return error.code;
    throw error;
  }
  return 'no error';
};

const on = (settings: FeedbackSettings): FeedbackSettings => ({
  ...settings,
  actions: {
    instructions: true,
    dropPreference: true,
    reschedule: true,
    redelivery: true,
    proofPhoto: true,
    reportProblem: true,
  },
  ratings: { ...settings.ratings, recipientEnabled: true, courierEnabled: true },
  tips: { ...settings.tips, enabled: true },
});

describe.each(TEST_MARKETS)('feedback rules in %s (handoff 95)', (code) => {
  const config = provider.get(testMarketId(code));
  const settings = on(config.settings);
  const { timeZone } = config;

  it('maps the delivery status to the page phase', () => {
    expect(phaseOf('EN_ROUTE_TO_DROPOFF')).toBe('running');
    expect(phaseOf('DELIVERED')).toBe('delivered');
    expect(phaseOf('DELIVERY_FAILED')).toBe('not_delivered');
    expect(phaseOf('CANCELLED')).toBe('cancelled');
  });

  it('folds control and format characters and refuses a text over the length', () => {
    expect(cleanText('  ring\u0007 the\u200b bell\u2028 ', 100)).toBe('ring the bell');
    expect(cleanText('   ', 10)).toBeNull();
    expect(codeOf(() => cleanText('x'.repeat(11), 10))).toBe('feedback.text-too-long');
  });

  describe('preferences', () => {
    it('keeps instructions, safe place and choice while it runs, up to the length', () => {
      const first = changePreference(
        undefined,
        {
          instructions: 'x'.repeat(settings.preferences.maxLength),
          dropPreference: 'hand_to_me',
        },
        running(),
        settings,
        NOW,
      );
      expect(first.instructions).toHaveLength(settings.preferences.maxLength);
      expect(first.dropPreference).toBe('hand_to_me');
      expect(
        codeOf(() =>
          changePreference(
            first,
            { instructions: 'x'.repeat(settings.preferences.maxLength + 1) },
            running(),
            settings,
            NOW,
          ),
        ),
      ).toBe('feedback.text-too-long');
      const second = changePreference(first, { safePlace: 'porch' }, running(), settings, NOW);
      expect(second).toMatchObject({
        dropPreference: 'hand_to_me',
        safePlace: 'porch',
        changes: 2,
      });
    });

    it('refuses at the door, after the end, when off, and past the Market’s change count', () => {
      expect(
        codeOf(() => changePreference(undefined, {}, running('AT_DROPOFF'), settings, NOW)),
      ).toBe('feedback.too-late');
      expect(codeOf(() => changePreference(undefined, {}, facts(), settings, NOW))).toBe(
        'feedback.too-late',
      );
      const off = { ...settings, actions: { ...settings.actions, dropPreference: false } };
      expect(
        codeOf(() =>
          changePreference(undefined, { dropPreference: 'leave_at_door' }, running(), off, NOW),
        ),
      ).toBe('feedback.action-off');
      let current = changePreference(undefined, { safePlace: 'a' }, running(), settings, NOW);
      for (let i = 1; i < settings.preferences.maxChanges; i += 1) {
        current = changePreference(current, { safePlace: 'b' }, running(), settings, NOW);
      }
      expect(
        codeOf(() => changePreference(current, { safePlace: 'c' }, running(), settings, NOW)),
      ).toBe('feedback.too-many-changes');
    });
  });

  describe('ratings', () => {
    const id = 'r1' as Id<'Rating'>;
    const tag = (target: 'delivery' | 'pickup' | 'dropoff') =>
      settings.ratings.tags[target][0]!.code;

    it('opens a review at or below the Market’s threshold and never otherwise', () => {
      const low = rate(
        {
          id,
          target: 'delivery',
          score: settings.ratings.reviewAtOrBelow,
          tags: [tag('delivery')],
        },
        facts(),
        settings,
        NOW,
      );
      expect(low).toMatchObject({
        reviewStatus: 'open',
        courierId: 'c1',
        sellerKey: 'halal butcher',
      });
      const high = rate(
        { id, target: 'delivery', score: settings.ratings.reviewAtOrBelow + 1, tags: [] },
        facts(),
        settings,
        NOW,
      );
      expect(high.reviewStatus).toBe('none');
      expect(closeReview(low, 'admin', 'called', NOW)).toMatchObject({
        reviewStatus: 'closed',
        reviewedBy: 'admin',
      });
    });

    it('lets the courier rate the pickup once picked up and the drop-off once ended', () => {
      const pickup = rate(
        { id, target: 'pickup', score: 2, tags: [tag('pickup')], ratedBy: 'c1' },
        running(),
        settings,
        NOW,
      );
      expect(pickup.sellerName).toBe('Halal Butcher');
      expect(
        codeOf(() =>
          rate(
            { id, target: 'dropoff', score: 4, tags: [], ratedBy: 'c1' },
            running(),
            settings,
            NOW,
          ),
        ),
      ).toBe('feedback.too-early');
      expect(
        rate(
          { id, target: 'dropoff', score: 4, tags: [tag('dropoff')], ratedBy: 'c1' },
          facts(),
          settings,
          NOW,
        ).target,
      ).toBe('dropoff');
    });

    it('refuses a bad score, an unknown or repeated tag, the wrong rater, late and when off', () => {
      const base = { id, target: 'delivery' as const, tags: [] as string[] };
      expect(codeOf(() => rate({ ...base, score: 0 }, facts(), settings, NOW))).toBe(
        'feedback.score-invalid',
      );
      expect(codeOf(() => rate({ ...base, score: 4.5 }, facts(), settings, NOW))).toBe(
        'feedback.score-invalid',
      );
      expect(
        codeOf(() => rate({ ...base, score: 4, tags: ['nope'] }, facts(), settings, NOW)),
      ).toBe('feedback.tag-unknown');
      expect(
        codeOf(() =>
          rate(
            { ...base, score: 4, tags: [tag('delivery'), tag('delivery')] },
            facts(),
            settings,
            NOW,
          ),
        ),
      ).toBe('feedback.tag-unknown');
      expect(codeOf(() => rate({ ...base, score: 4, ratedBy: 'c1' }, facts(), settings, NOW))).toBe(
        'feedback.rating-target',
      );
      const late = NOW.add({ hours: settings.ratings.windowDays * 24 + 2 });
      expect(codeOf(() => rate({ ...base, score: 4 }, facts(), settings, late))).toBe(
        'feedback.too-late',
      );
      const off = { ...settings, ratings: { ...settings.ratings, recipientEnabled: false } };
      expect(codeOf(() => rate({ ...base, score: 4 }, facts(), off, NOW))).toBe(
        'feedback.action-off',
      );
      expect(codeOf(() => rate({ ...base, score: 4 }, running(), settings, NOW))).toBe(
        'feedback.too-early',
      );
    });

    it('summarises per target, per courier (fewest stars first) and per seller pickup', () => {
      const summary = summarize([
        {
          target: 'delivery',
          score: 5,
          tags: ['a'],
          courierId: 'c1',
          sellerKey: null,
          sellerName: null,
        },
        {
          target: 'delivery',
          score: 1,
          tags: ['a'],
          courierId: 'c2',
          sellerKey: null,
          sellerName: null,
        },
        {
          target: 'delivery',
          score: 4,
          tags: [],
          courierId: 'c1',
          sellerKey: null,
          sellerName: null,
        },
        { target: 'pickup', score: 2, tags: [], courierId: 'c1', sellerKey: 's', sellerName: 'S' },
      ]);
      expect(summary.targets.delivery).toEqual({
        count: 3,
        average: 3.3,
        distribution: [1, 0, 0, 1, 1],
      });
      expect(summary.couriers.map((row) => row.courierId)).toEqual(['c2', 'c1']);
      expect(summary.sellers).toEqual([
        { sellerKey: 's', sellerName: 'S', count: 1, average: 2, distribution: [0, 1, 0, 0, 0] },
      ]);
      expect(summary.tags.delivery).toEqual({ a: 2 });
    });
  });

  it('takes a problem report of a Market type, up to the Market’s count', () => {
    const type = settings.problems.types[0]!;
    const report = reportProblem(
      { id: 'p1' as Id<'Problem'>, type, comment: ' broken ' },
      0,
      facts(),
      settings,
      NOW,
    );
    expect(report).toMatchObject({ type, comment: 'broken', status: 'open' });
    expect(
      codeOf(() =>
        reportProblem(
          { id: 'p2' as Id<'Problem'>, type },
          settings.problems.maxPerDelivery,
          facts(),
          settings,
          NOW,
        ),
      ),
    ).toBe('feedback.too-many-problems');
  });

  describe('new windows', () => {
    it('offers windows in the Market’s day, from the lead time, at most the days ahead', () => {
      const windows = windowsFor(settings, timeZone, NOW);
      expect(windows.length).toBeGreaterThan(0);
      const { minLeadMinutes, windowMinutes, dayStart, maxDaysAhead } = settings.reschedule;
      for (const window of windows) {
        expect(
          Temporal.Instant.compare(window.start, NOW.add({ minutes: minLeadMinutes })),
        ).toBeGreaterThanOrEqual(0);
        expect(
          Temporal.Instant.compare(window.start, NOW.add({ hours: maxDaysAhead * 24 })),
        ).toBeLessThanOrEqual(0);
        expect(window.end.since(window.start).total('minutes')).toBe(windowMinutes);
        const local = window.start
          .toZonedDateTimeISO(timeZone)
          .toPlainTime()
          .toString({ smallestUnit: 'minute' });
        expect(local >= dayStart).toBe(true);
      }
    });

    it('reschedules before pickup, redelivers after a failed attempt, within the count', () => {
      expect(requestKindFor(running('ASSIGNED'), settings)).toBe('reschedule');
      expect(requestKindFor(facts({ status: 'DELIVERY_FAILED' }), settings)).toBe('redelivery');
      expect(requestKindFor(facts(), settings)).toBeNull();
      const start = windowsFor(settings, timeZone, NOW)[0]!.start;
      const input = {
        id: 'q1' as Id<'FeedbackRequest'>,
        kind: 'reschedule' as const,
        windowStart: start,
      };
      expect(requestWindow(input, 0, running('ASSIGNED'), settings, timeZone, NOW).status).toBe(
        'sent',
      );
      expect(
        codeOf(() =>
          requestWindow(
            input,
            settings.reschedule.maxRequests,
            running('ASSIGNED'),
            settings,
            timeZone,
            NOW,
          ),
        ),
      ).toBe('feedback.too-many-requests');
      expect(
        codeOf(() =>
          requestWindow(
            { ...input, windowStart: start.add({ minutes: 7 }) },
            0,
            running('ASSIGNED'),
            settings,
            timeZone,
            NOW,
          ),
        ),
      ).toBe('feedback.window-invalid');
      expect(codeOf(() => requestWindow(input, 0, facts(), settings, timeZone, NOW))).toBe(
        'feedback.action-off',
      );
    });
  });

  describe('tips', () => {
    it('opens after delivery within the hours and takes an amount up to the Market’s cap', () => {
      expect(tipOpen(facts(), settings, NOW)).toBe(true);
      expect(tipOpen(facts(), settings, NOW.add({ hours: settings.tips.windowHours + 2 }))).toBe(
        false,
      );
      expect(tipOpen(facts({ courierId: null }), settings, NOW)).toBe(false);
      const tip = newTip(
        { id: 't1' as Id<'Tip'>, amount: settings.tips.maxMinor },
        facts(),
        settings,
        NOW,
      );
      expect(tip).toMatchObject({
        courierId: 'c1',
        amount: settings.tips.maxMinor,
        currency: 'XXX',
        status: 'pending',
      });
      expect(
        codeOf(() =>
          newTip(
            { id: 't2' as Id<'Tip'>, amount: settings.tips.maxMinor + 1 },
            facts(),
            settings,
            NOW,
          ),
        ),
      ).toBe('feedback.tip-amount');
      expect(
        codeOf(() => newTip({ id: 't3' as Id<'Tip'>, amount: 1.5 }, facts(), settings, NOW)),
      ).toBe('feedback.tip-amount');
      const off = { ...settings, tips: { ...settings.tips, enabled: false } };
      expect(codeOf(() => newTip({ id: 't4' as Id<'Tip'>, amount: 100 }, facts(), off, NOW))).toBe(
        'feedback.tip-closed',
      );
    });
  });

  it('shows the proof photo only after delivery, within the retention days', () => {
    expect(proofPhotoOpen(facts(), settings, NOW)).toBe(true);
    expect(proofPhotoOpen(running(), settings, NOW)).toBe(false);
    const later = NOW.add({ hours: settings.retention.proofPhotoDays * 24 + 2 });
    expect(proofPhotoOpen(facts(), settings, later)).toBe(false);
  });

  it('picks the page language from the ask, the recipient, the browser, else the Market’s first', () => {
    const languages = config.settings.languages;
    const other = languages[languages.length - 1]!;
    expect(pageLanguage(languages, other, null, [])).toBe(other);
    expect(pageLanguage(languages, 'xx', `${other}-XX`, [])).toBe(other);
    expect(pageLanguage(languages, undefined, null, ['xx', `${other}_YY`])).toBe(other);
    expect(pageLanguage(languages, undefined, null, [])).toBe(languages[0]);
  });
});
