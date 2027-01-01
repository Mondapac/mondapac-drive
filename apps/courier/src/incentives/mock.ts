import type { Clock } from '../platform/clock/clock';
import { dateIn } from '../domain/shift-plan';
import type { IncentivesApi } from './api';
import type { CourierCampaign, CourierIncentives, DemandMap } from './schemas';

interface Options {
  readonly clock: Clock;
  readonly requireSession: () => void;
  readonly currency: string;
  /** Where the sample areas are drawn around. */
  readonly around: { readonly lat: number; readonly lng: number };
}

/** A square of about 1.5 km on a side, as `[lng, lat]` points. */
function square(lng: number, lat: number): [number, number][] {
  const half = 0.007;
  return [
    [lng - half, lat - half],
    [lng + half, lat - half],
    [lng + half, lat + half],
    [lng - half, lat + half],
  ];
}

/**
 * The incentive routes in memory: one campaign of each kind and four areas. The amounts are in
 * minor units, so they read as $2.00 in a two-decimal currency and as 200 in one without.
 */
export function createMockIncentives({ clock, requireSession, currency, around }: Options) {
  const flags = { offered: true, source: 'recent' as DemandMap['source'] };
  const money = (amount: string) => ({ amount, currency });
  const timeZone = 'UTC';
  const dayAfter = (days: number) => dateIn(clock.now() + days * 86_400_000, timeZone);

  const campaign = (
    id: string,
    name: string,
    rule: CourierCampaign['rule'],
    progress: Omit<CourierCampaign['progress'], 'earned'> & { earned: string },
    more: {
      readonly areas?: string[];
      readonly liveNow?: boolean;
      readonly schedule?: Partial<CourierCampaign['schedule']>;
    } = {},
  ): CourierCampaign => ({
    id,
    name,
    rule,
    areas: more.areas ?? [],
    liveNow: more.liveNow ?? true,
    schedule: {
      from: dayAfter(-2),
      to: dayAfter(5),
      dailyFrom: null,
      dailyTo: null,
      weekdays: [],
      ...more.schedule,
    },
    progress: { ...progress, earned: money(progress.earned) },
  });

  const incentives = (): CourierIncentives => ({
    offered: flags.offered,
    currency,
    timeZone,
    tier: flags.offered
      ? {
          code: 'silver',
          rank: 1,
          deliveries: 96,
          windowDays: 28,
          earlyBookingMinutes: 60,
          next: { code: 'gold', minDeliveries: 150 },
        }
      : null,
    campaigns: flags.offered
      ? [
          campaign(
            'incentive-peak',
            'Dinner rush',
            { kind: 'peak', perDelivery: '200' },
            { count: 3, target: null, completed: false, earned: '600' },
            { areas: ['city-centre'], schedule: { dailyFrom: '17:00', dailyTo: '20:00' } },
          ),
          campaign(
            'incentive-challenge',
            'Week challenge',
            { kind: 'challenge', deliveries: 20, reward: '3000' },
            { count: 12, target: 20, completed: false, earned: '0' },
          ),
          campaign(
            'incentive-streak',
            'Five day streak',
            { kind: 'streak', days: 5, minPerDay: 3, reward: '3000' },
            { count: 5, target: 5, completed: true, earned: '3000' },
          ),
          campaign(
            'incentive-guarantee',
            'Lunch minimum',
            { kind: 'guarantee', hourly: '2500', minDeliveries: 1 },
            { count: 1, target: null, completed: false, earned: '450' },
            {
              liveNow: false,
              schedule: { dailyFrom: '11:00', dailyTo: '14:00', weekdays: [1, 2, 3, 4, 5] },
            },
          ),
          campaign(
            'incentive-referral',
            'New driver bonus',
            { kind: 'referral', deliveries: 20, withinDays: 30, reward: '10000' },
            { count: 4, target: 20, completed: false, earned: '0' },
            { liveNow: false, schedule: { from: dayAfter(1), to: dayAfter(31) } },
          ),
        ]
      : [],
    earnedThisWeek: money(flags.offered ? '4050' : '0'),
  });

  const area = (
    code: string,
    level: DemandMap['areas'][number]['level'],
    offset: readonly [number, number] | null,
    bonusNow = false,
  ): DemandMap['areas'][number] => {
    const centre: [number, number] | null = offset
      ? [around.lng + offset[0], around.lat + offset[1]]
      : null;
    return { code, level, bonusNow, centre, boundary: centre ? square(...centre) : null };
  };

  const api: IncentivesApi = {
    incentives() {
      requireSession();
      return Promise.resolve(incentives());
    },
    demandMap() {
      requireSession();
      return Promise.resolve({
        offered: flags.offered,
        source: flags.source,
        generatedAt: new Date(clock.now()).toISOString(),
        refreshSeconds: 60,
        areas: flags.offered
          ? [
              area('riverside', 'steady', [0.018, 0]),
              area('city-centre', 'busy', [0, 0], true),
              area('hillside', 'quiet', [0, 0.018]),
              area('outer-district', 'quiet', null),
            ]
          : [],
      });
    },
  };
  return {
    api,
    inspect: {
      setOffered(offered: boolean) {
        flags.offered = offered;
      },
      setSource(source: DemandMap['source']) {
        flags.source = source;
      },
    },
  };
}
