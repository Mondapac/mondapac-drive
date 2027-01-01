import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { incentivesMarkets } from '../../../../test/support/incentives-markets';
import { TEST_MARKETS, testMarketId } from '../../../../test/support/test-config';
import {
  cancelCampaign,
  createCampaign,
  decideCampaign,
  evaluatedUntil,
  exhaustCampaign,
  statusAt,
  type CampaignRule,
  type CampaignState,
} from './campaign';
import { centreOf, levelFromForecast, levelFromRecent } from './demand';
import { candidates, onlineMinutes, streakOf, type DeliveryFact } from './evaluation';
import {
  clockText,
  countsAt,
  instantOf,
  localMoment,
  parseClock,
  scheduleDays,
  type Schedule,
} from './schedule';
import { tierOf } from './tier';

const campaignId = 'campaign-1' as Id<'Campaign'>;

describe.each(TEST_MARKETS)('incentives rules in %s', (code) => {
  const marketId = testMarketId(code);
  const settings = incentivesMarkets.settings(marketId);
  const timeZone = incentivesMarkets.timeZone(marketId);
  const currency = incentivesMarkets.currency(marketId);
  // Midday local time on 2027-03-01 (a Monday).
  const now = instantOf('2027-03-01', 12 * 60, timeZone);
  const context = { now, timeZone, currency, settings };

  const schedule: Schedule = {
    from: '2027-03-01',
    to: '2027-03-07',
    dailyFrom: 11 * 60,
    dailyTo: 14 * 60,
    weekdays: [],
  };

  function campaign(rule: CampaignRule, overrides: Partial<Schedule> = {}): CampaignState {
    return createCampaign(
      {
        id: campaignId,
        name: '  Lunch rush  ',
        rule,
        schedule: { ...schedule, ...overrides },
        areas: ['B', 'A'],
        budgetMinor: BigInt(settings.limits.maxCampaignBudget),
        createdBy: 'admin-1',
      },
      context,
    );
  }

  let seq = 0;
  function fact(
    courierId: string,
    date: string,
    minute: number,
    more: Partial<DeliveryFact> = {},
  ): DeliveryFact {
    seq += 1;
    return {
      deliveryId: `d${String(seq).padStart(4, '0')}`,
      courierId,
      serviceAreaCode: 'A',
      deliveredAt: instantOf(date, minute, timeZone),
      date,
      minute,
      payStatus: 'paid',
      earningMinor: 500n,
      ...more,
    };
  }

  const approved = (state: CampaignState) =>
    decideCampaign(state, { approve: true, by: 'admin-2', note: null, now });

  const peak: CampaignRule = { kind: 'peak', perDelivery: settings.peak.perDelivery.default };

  describe('campaigns', () => {
    it('creates a pending campaign in the Market currency, trimmed and sorted, over local days', () => {
      const created = campaign(peak, { weekdays: [5, 1] });
      expect(created).toMatchObject({
        name: 'Lunch rush',
        status: 'pending',
        currency,
        areas: ['A', 'B'],
        schedule: { weekdays: [1, 5] },
        startsAt: instantOf('2027-03-01', 0, timeZone),
        endsAt: instantOf('2027-03-08', 0, timeZone),
      });
      expect(statusAt(created, now)).toBe('pending');
    });

    it.each<[string, () => CampaignState, string]>([
      [
        'a short name',
        () =>
          createCampaign(
            {
              id: campaignId,
              name: 'x',
              rule: peak,
              schedule,
              areas: [],
              budgetMinor: 1n,
              createdBy: 'a',
            },
            context,
          ),
        'incentives.campaign.name-invalid',
      ],
      [
        'an amount over the cap',
        () => campaign({ kind: 'peak', perDelivery: settings.peak.perDelivery.max + 1 }),
        'incentives.campaign.amount-invalid',
      ],
      [
        'a zero reward',
        () =>
          campaign({
            kind: 'challenge',
            deliveries: settings.challenge.deliveries.default,
            reward: 0,
          }),
        'incentives.campaign.amount-invalid',
      ],
      [
        'too few deliveries',
        () =>
          campaign({
            kind: 'challenge',
            deliveries: settings.challenge.deliveries.min - 1,
            reward: 100,
          }),
        'incentives.campaign.deliveries-invalid',
      ],
      [
        'a past start',
        () => campaign(peak, { from: '2027-02-28' }),
        'incentives.campaign.dates-past',
      ],
      [
        'an end before the start',
        () => campaign(peak, { to: '2027-02-28', from: '2027-03-02' }),
        'incentives.campaign.dates-invalid',
      ],
      [
        'an impossible date',
        () => campaign(peak, { to: '2027-02-30' }),
        'incentives.campaign.dates-invalid',
      ],
      [
        'too many days',
        () =>
          campaign(peak, {
            to: Temporal.PlainDate.from('2027-03-01')
              .add({ days: settings.limits.maxCampaignDays })
              .toString(),
          }),
        'incentives.campaign.too-long',
      ],
      [
        'a streak longer than the campaign',
        () => campaign({ kind: 'streak', days: 8, minPerDay: 1, reward: 100 }),
        'incentives.campaign.too-short',
      ],
      [
        'a window under 30 minutes',
        () => campaign(peak, { dailyFrom: 600, dailyTo: 620 }),
        'incentives.campaign.window-invalid',
      ],
      [
        'half a window',
        () => campaign(peak, { dailyTo: null }),
        'incentives.campaign.window-invalid',
      ],
      [
        'a weekday 8',
        () => campaign(peak, { weekdays: [8] }),
        'incentives.campaign.weekdays-invalid',
      ],
      [
        'a repeated area',
        () =>
          createCampaign(
            {
              id: campaignId,
              name: 'Lunch',
              rule: peak,
              schedule,
              areas: ['A', 'A'],
              budgetMinor: 1n,
              createdBy: 'a',
            },
            context,
          ),
        'incentives.campaign.areas-invalid',
      ],
      [
        'a budget over the cap',
        () =>
          createCampaign(
            {
              id: campaignId,
              name: 'Lunch',
              rule: peak,
              schedule,
              areas: [],
              budgetMinor: BigInt(settings.limits.maxCampaignBudget) + 1n,
              createdBy: 'a',
            },
            context,
          ),
        'incentives.campaign.budget-invalid',
      ],
    ])('refuses %s', (_case, make, errorCode) => {
      expect(make).toThrow(expect.objectContaining({ code: errorCode }) as Error);
    });

    it('refuses a kind switched off in the settings', () => {
      const off = { ...settings, kinds: { ...settings.kinds, peak: false } };
      expect(() =>
        createCampaign(
          {
            id: campaignId,
            name: 'Lunch',
            rule: peak,
            schedule,
            areas: [],
            budgetMinor: 1n,
            createdBy: 'a',
          },
          { ...context, settings: off },
        ),
      ).toThrow(expect.objectContaining({ code: 'incentives.campaign.kind-off' }) as Error);
    });

    it('needs a second admin to approve, then runs by time', () => {
      const created = campaign(peak, { from: '2027-03-02' });
      expect(() =>
        decideCampaign(created, { approve: true, by: 'admin-1', note: null, now }),
      ).toThrow(expect.objectContaining({ code: 'incentives.campaign.same-admin' }) as Error);
      const ok = approved(created);
      expect(ok).toMatchObject({ status: 'approved', decidedBy: 'admin-2', version: 2 });
      expect(statusAt(ok, now)).toBe('scheduled');
      expect(statusAt(ok, instantOf('2027-03-03', 0, timeZone))).toBe('active');
      expect(statusAt(ok, instantOf('2027-03-08', 0, timeZone))).toBe('ended');
      expect(() => approved(ok)).toThrow(
        expect.objectContaining({ code: 'incentives.campaign.not-pending' }) as Error,
      );
    });

    it('refuses to approve an ended campaign, but may reject it', () => {
      const created = campaign(peak);
      const later = instantOf('2027-03-09', 0, timeZone);
      expect(() =>
        decideCampaign(created, { approve: true, by: 'admin-2', note: null, now: later }),
      ).toThrow(expect.objectContaining({ code: 'incentives.campaign.ended' }) as Error);
      expect(
        decideCampaign(created, { approve: false, by: 'admin-2', note: 'no', now: later }).status,
      ).toBe('rejected');
    });

    it('cancels only an open campaign, and exhausts only an approved one', () => {
      const running = approved(campaign(peak));
      expect(cancelCampaign(running, 'admin-3', null, now).status).toBe('cancelled');
      const ended = instantOf('2027-03-09', 0, timeZone);
      expect(() => cancelCampaign(running, 'admin-3', null, ended)).toThrow(
        expect.objectContaining({ code: 'incentives.campaign.not-open' }) as Error,
      );
      expect(exhaustCampaign(running).status).toBe('exhausted');
      expect(exhaustCampaign(campaign(peak)).status).toBe('pending');
    });

    it('works a referral out for its drivers’ window after its end, the others a day later', () => {
      const referral = campaign({ kind: 'referral', deliveries: 5, withinDays: 10, reward: 100 });
      expect(evaluatedUntil(referral, settings)).toEqual(referral.endsAt.add({ hours: 24 * 11 }));
      expect(evaluatedUntil(campaign(peak), settings)).toEqual(
        campaign(peak).endsAt.add({ hours: 24, minutes: settings.limits.settleMinutes }),
      );
    });
  });

  describe('awards', () => {
    it('pays a peak bonus per paid delivery inside the areas and window only', () => {
      const running = approved(campaign(peak));
      const inside = fact('c1', '2027-03-01', 11 * 60 + 5);
      const out = [
        fact('c1', '2027-03-01', 10 * 60), // before the window
        fact('c1', '2027-03-01', 14 * 60), // window end excluded
        fact('c1', '2027-03-01', 12 * 60, { serviceAreaCode: 'C' }),
        fact('c1', '2027-03-01', 12 * 60, { payStatus: 'pending', earningMinor: null }),
      ];
      const owed = candidates({
        campaign: running,
        facts: [...out, inside],
        online: [],
        referrals: new Map(),
        now: instantOf('2027-03-02', 0, timeZone),
        timeZone,
        settleMinutes: settings.limits.settleMinutes,
      });
      expect(owed).toEqual([
        {
          courierId: 'c1',
          reason: `delivery:${inside.deliveryId}`,
          amountMinor: BigInt(settings.peak.perDelivery.default),
          date: '2027-03-01',
          at: inside.deliveredAt,
        },
      ]);
    });

    it('pays a challenge once, when the Nth counted delivery is made', () => {
      const running = approved(campaign({ kind: 'challenge', deliveries: 3, reward: 900 }));
      const facts = [1, 2, 3, 4].map((n) => fact('c1', '2027-03-02', 11 * 60 + n));
      const two = fact('c2', '2027-03-02', 12 * 60);
      const owed = candidates({
        campaign: running,
        facts: [...facts, two],
        online: [],
        referrals: new Map(),
        now: instantOf('2027-03-03', 0, timeZone),
        timeZone,
        settleMinutes: 0,
      });
      expect(owed).toEqual([
        expect.objectContaining({
          courierId: 'c1',
          reason: 'challenge',
          amountMinor: 900n,
          at: facts[2]!.deliveredAt,
        }),
      ]);
    });

    it('counts a streak in consecutive schedule days met, never declines', () => {
      const running = approved(
        campaign({ kind: 'streak', days: 3, minPerDay: 2, reward: 700 }, { weekdays: [1, 2, 4] }),
      );
      // Monday, Tuesday, Thursday are the schedule days: Wednesday is skipped, not a break.
      const facts = ['2027-03-01', '2027-03-02', '2027-03-04'].flatMap((date) => [
        fact('c1', date, 11 * 60 + 1),
        fact('c1', date, 11 * 60 + 2),
      ]);
      expect(streakOf(running, facts, 2, 3)).toEqual({
        best: 3,
        current: 3,
        reachedOn: '2027-03-04',
      });
      const broken = facts.filter((f) => f.date !== '2027-03-02');
      expect(streakOf(running, broken, 2, 3).reachedOn).toBeNull();
      const owed = candidates({
        campaign: running,
        facts,
        online: [],
        referrals: new Map(),
        now: instantOf('2027-03-05', 0, timeZone),
        timeZone,
        settleMinutes: 0,
      });
      expect(owed).toEqual([
        expect.objectContaining({
          courierId: 'c1',
          reason: 'streak',
          amountMinor: 700n,
          date: '2027-03-04',
        }),
      ]);
      expect(scheduleDays(running.schedule)).toEqual(['2027-03-01', '2027-03-02', '2027-03-04']);
    });

    it('tops a guarantee up to the hourly minimum for time online, less delivery pay, once settled', () => {
      const running = approved(campaign({ kind: 'guarantee', hourly: 3000, minDeliveries: 1 }));
      const worked = fact('c1', '2027-03-01', 12 * 60, { earningMinor: 2000n });
      const idle = fact('c2', '2027-03-01', 12 * 60, { earningMinor: 9000n });
      const online = [
        // Two overlapping spans over the 3-hour window count once: 11:30 to 14:00 is 150 minutes.
        {
          courierId: 'c1',
          start: instantOf('2027-03-01', 11 * 60 + 30, timeZone),
          end: instantOf('2027-03-01', 13 * 60, timeZone),
        },
        {
          courierId: 'c1',
          start: instantOf('2027-03-01', 12 * 60, timeZone),
          end: instantOf('2027-03-01', 15 * 60, timeZone),
        },
        { courierId: 'c3', start: instantOf('2027-03-01', 11 * 60, timeZone), end: null },
      ];
      const base = {
        campaign: running,
        facts: [worked, idle],
        online,
        referrals: new Map(),
        timeZone,
        settleMinutes: 60,
      };
      // Not yet: the window ended at 14:00 and pay settles for 60 minutes.
      expect(candidates({ ...base, now: instantOf('2027-03-01', 14 * 60 + 59, timeZone) })).toEqual(
        [],
      );
      const owed = candidates({ ...base, now: instantOf('2027-03-01', 15 * 60, timeZone) });
      // c1: 3000 × 150 / 60 = 7500, less 2000 paid. c2 earned more than owed; c3 made no delivery.
      expect(owed).toEqual([
        expect.objectContaining({ courierId: 'c1', reason: 'day:2027-03-01', amountMinor: 5500n }),
      ]);
      expect(
        onlineMinutes(
          online.slice(0, 2),
          instantOf('2027-03-01', 11 * 60, timeZone),
          instantOf('2027-03-01', 14 * 60, timeZone),
          now,
        ),
      ).toBe(150);
    });

    it('rewards a referred driver for N deliveries within the days after a referral started in the dates', () => {
      const running = approved(
        campaign(
          { kind: 'referral', deliveries: 2, withinDays: 7, reward: 5000 },
          { dailyFrom: null, dailyTo: null },
        ),
      );
      const start = instantOf('2027-03-02', 9 * 60, timeZone);
      const facts = [
        fact('c1', '2027-03-01', 20 * 60), // before the referral started
        fact('c1', '2027-03-03', 9 * 60),
        fact('c1', '2027-03-05', 8 * 60), // within seven days
        fact('c2', '2027-03-03', 9 * 60),
        fact('c2', '2027-03-03', 10 * 60),
      ];
      const owed = candidates({
        campaign: running,
        facts,
        online: [],
        referrals: new Map([
          ['c1', start],
          ['c2', instantOf('2027-02-20', 0, timeZone)], // referred before the campaign
        ]),
        now: instantOf('2027-03-10', 0, timeZone),
        timeZone,
        settleMinutes: 0,
      });
      expect(owed).toEqual([
        expect.objectContaining({
          courierId: 'c1',
          reason: 'referral',
          amountMinor: 5000n,
          date: '2027-03-05',
        }),
      ]);
    });
  });

  describe('tiers and demand', () => {
    it('ranks by completed deliveries in the Market’s levels', () => {
      const levels = settings.tiers.levels;
      expect(tierOf(0, levels)).toMatchObject({
        rank: 0,
        level: levels[0],
        next: levels[1] ?? null,
      });
      const top = levels[levels.length - 1]!;
      expect(tierOf(top.minDeliveries, levels)).toMatchObject({
        rank: levels.length - 1,
        next: null,
      });
      if (levels.length > 1) {
        expect(tierOf(levels[1]!.minDeliveries - 1, levels).rank).toBe(0);
      }
    });

    it('calls demand busy, steady or quiet from the settings', () => {
      const map = settings.demandMap;
      expect(levelFromRecent(map.busyAt, map)).toBe('busy');
      expect(levelFromRecent(Math.max(0, map.quietBelow - 1), map)).toBe('quiet');
      expect(levelFromForecast({ expected: 3, gap: map.busyGap }, map.busyGap)).toBe('busy');
      expect(levelFromForecast({ expected: 3, gap: map.busyGap - 1 }, map.busyGap)).toBe('steady');
      expect(levelFromForecast(undefined, map.busyGap)).toBe('quiet');
      expect(centreOf(null)).toBeNull();
      expect(
        centreOf([
          [0, 0],
          [2, 0],
          [2, 2],
          [0, 2],
        ]),
      ).toEqual([1, 1]);
    });

    it('reads clocks and local moments in the Market time zone', () => {
      expect(parseClock('09:30')).toBe(570);
      expect(parseClock('24:00')).toBe(1440);
      expect(parseClock('9:30')).toBeUndefined();
      expect(clockText(570)).toBe('09:30');
      expect(localMoment(now, timeZone)).toEqual({ date: '2027-03-01', minute: 720 });
      expect(countsAt(schedule, { date: '2027-03-01', minute: 660 })).toBe(true);
      expect(countsAt(schedule, { date: '2027-03-08', minute: 660 })).toBe(false);
    });
  });
});
