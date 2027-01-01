import { describe, expect, it } from 'vitest';
import { createTranslator } from 'next-intl';
import messages from '../../messages/en.json';
import { cardsOf } from '../settings/pages.ts';
import {
  OPEN_SETTINGS,
  buildCampaign,
  dateText,
  daysIn,
  formSettingsOf,
  reasonOf,
  ruleDefaults,
  spentPercent,
  tabOf,
  todayIn,
  type Draft,
} from './model.ts';
import type { SectionPage } from '../settings/types.ts';

const leaf = (path: string, value: unknown) => ({
  path,
  kind: 'integer' as const,
  value,
  defaultValue: value,
});

const page = (currency: string): SectionPage => ({
  section: 'incentives',
  category: 'pricing',
  needsApproval: true,
  leaves: [
    leaf('incentives.kinds.referral', false),
    leaf('incentives.limits.maxCampaignBudget', 500_000),
    leaf('incentives.limits.maxCampaignDays', 31),
    leaf('incentives.challenge.deliveries.default', 20),
    leaf('incentives.challenge.deliveries.min', 3),
    leaf('incentives.challenge.deliveries.max', 200),
    leaf('incentives.challenge.reward.default', 3000),
    leaf('incentives.challenge.reward.max', 20_000),
  ],
  context: {
    currency,
    timeZone: 'Pacific/Auckland',
    taxRateBps: 0,
    pricesIncludeTax: true,
    areas: [{ code: 'central', postcodes: [] }],
  },
  inForce: null,
  scheduled: [],
  pending: null,
  history: [],
});

const draft = (patch: Partial<Draft> = {}): Draft => ({
  name: 'Weekend challenge',
  kind: 'challenge',
  rule: { 'challenge.deliveries': '20', 'challenge.reward': '30' },
  from: '2027-01-04',
  to: '2027-01-10',
  dailyFrom: '',
  dailyTo: '',
  weekdays: [6, 1],
  areas: [],
  budget: '1000',
  ...patch,
});

describe('new campaign', () => {
  it.each([
    ['AUD', '30.00', '3000', '100000'],
    ['JPY', '3000', '30', '1000'],
  ])('sends %s amounts as minor units', (currency, prefill, reward, budget) => {
    const settings = formSettingsOf(page(currency));
    expect(ruleDefaults(settings, currency)['challenge.reward']).toBe(prefill);
    const built = buildCampaign(draft(), settings, currency);
    expect(built).toMatchObject({
      ok: true,
      campaign: {
        rule: { kind: 'challenge', deliveries: 20, reward },
        schedule: { dailyFrom: null, dailyTo: null, weekdays: [1, 6] },
        budget,
      },
    });
  });

  it('refuses decimals in a currency without them', () => {
    const built = buildCampaign(draft({ budget: '10.50' }), OPEN_SETTINGS, 'JPY');
    expect(built).toEqual({ ok: false, problems: { budget: 'amount' } });
  });

  it('holds the section bounds', () => {
    const settings = formSettingsOf(page('AUD'));
    expect(settings.kinds).not.toContain('referral');
    const built = buildCampaign(
      draft({
        name: 'ab',
        rule: { 'challenge.deliveries': '2', 'challenge.reward': '200.01' },
        to: '2027-03-01',
        dailyFrom: '18:00',
        dailyTo: '17:00',
        budget: '5000.01',
      }),
      settings,
      'AUD',
    );
    expect(built).toEqual({
      ok: false,
      problems: {
        name: 'name',
        'challenge.deliveries': 'count',
        'challenge.reward': 'amount-max',
        to: 'days-max',
        dailyTo: 'daily',
        budget: 'amount-max',
      },
    });
  });
});

describe('display helpers', () => {
  it('counts days and refuses a reversed range', () => {
    expect(daysIn('2027-01-01', '2027-01-01')).toBe(1);
    expect(daysIn('2027-01-02', '2027-01-01')).toBe(0);
  });

  it('keeps calendar dates and finds today in the Market zone', () => {
    expect(dateText('2027-01-01', 'en')).toBe('Jan 1, 2027');
    expect(todayIn('Pacific/Auckland', new Date('2026-12-31T20:00:00Z'))).toBe('2027-01-01');
  });

  it('caps the budget bar and reads tabs and reasons', () => {
    const money = (amount: string) => ({ amount, currency: 'JPY' });
    expect(spentPercent(money('500'), money('1000'))).toBe(50);
    expect(spentPercent(money('1500'), money('1000'))).toBe(100);
    expect(spentPercent(money('0'), money('0'))).toBe(0);
    expect(tabOf('finished')).toBe('finished');
    expect(tabOf('toString')).toBe('running');
    expect(reasonOf('day:2027-01-01')).toEqual({ key: 'day', detail: '2027-01-01' });
    expect(reasonOf('bonus')).toEqual({ key: 'other', detail: '' });
  });
});

describe('settings page (two admins)', () => {
  it('names every field of every card and keeps the levels editor out of the fields', () => {
    const t = createTranslator({ locale: 'en', messages }) as unknown as (key: string) => string;
    const paths = [
      'incentives.state',
      'incentives.kinds.peak',
      'incentives.limits.monthlyBudget',
      'incentives.peak.perDelivery.max',
      'incentives.referral.withinDays.min',
      'incentives.demandMap.busyGap',
      'incentives.tiers.windowDays',
      'incentives.tiers.levels',
    ];
    const cards = cardsOf(
      'incentives',
      paths.map((path) => leaf(path, 1)),
    );
    const fields = cards.flatMap((card) => card.fields);
    expect(fields.map((field) => field.path)).toEqual(
      expect.not.arrayContaining(['incentives.tiers.levels']),
    );
    expect(fields).toHaveLength(paths.length - 1);
    expect(cards.at(-1)?.id).toBe('incentive-tiers');
    for (const card of cards) {
      expect(t(card.titleKey)).not.toContain('settings.');
      for (const field of card.fields) {
        expect(t(field.labelKey)).not.toContain('settings.');
        expect(t(field.helpKey!)).not.toContain('settings.');
      }
    }
    expect(t('settings.hub.about.incentives')).toContain('second admin');
  });
});
