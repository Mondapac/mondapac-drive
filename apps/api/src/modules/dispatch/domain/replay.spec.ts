import { geoPoint, type GeoPoint } from '@mondapac-drive/shared-kernel';
import { AU, ZZ, dispatchSettings } from '../../../../test/support/dispatch-markets';
import { generateDay, replay, type ReplayOptions } from './replay';

const P1 = geoPoint(-27.47, 153.02);
const north = (point: GeoPoint, metres: number) =>
  geoPoint(point.lat + metres / 111_000, point.lng);
const T0 = 1_800_000_000_000;

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('replay simulator in %s (handoff 82)', (_code, marketId) => {
  const settings = dispatchSettings.get(marketId);
  const options = (over: Partial<ReplayOptions> = {}): ReplayOptions => ({
    speedKmh: 30,
    roadFactor: 1.3,
    serviceMinutes: 4,
    tickSeconds: 5,
    searchRadiusMetres: settings.searchRadiusMetres,
    batch: { enabled: false, intervalSeconds: 15, maxJobs: 50 },
    soonFree: { ...settings.smart.soonFree, state: 'off' },
    stacking: { ...settings.smart.stacking, state: 'off' },
    drainMinutes: 120,
    ...over,
  });

  it('stacks two orders from one pickup onto one courier, and they arrive sooner', () => {
    const day = {
      couriers: [{ id: 'c1', at: north(P1, 1000) }],
      orders: [
        { id: 'o1', atMs: T0, pickup: P1, dropoff: north(P1, 3000), onDemand: true },
        { id: 'o2', atMs: T0 + 60_000, pickup: P1, dropoff: north(P1, 3500), onDemand: true },
      ],
    };
    const alone = replay(day, options());
    const together = replay(
      day,
      options({ stacking: { ...settings.smart.stacking, state: 'on', maxOrders: 2 } }),
    );
    expect(alone).toMatchObject({ assigned: 2, stacked: 0 });
    expect(together).toMatchObject({ assigned: 2, stacked: 1 });
    expect(together.deliveryAvg).toBeLessThan(alone.deliveryAvg);
  });

  it('batch matching drives less to pickups than one order after the other', () => {
    const P2 = north(P1, 2000);
    const day = {
      couriers: [
        { id: 'c1', at: north(P1, 500) },
        { id: 'c2', at: north(P1, -1000) },
      ],
      orders: [
        { id: 'o1', atMs: T0, pickup: P1, dropoff: north(P1, -3000), onDemand: true },
        { id: 'o2', atMs: T0, pickup: P2, dropoff: north(P2, 3000), onDemand: true },
      ],
    };
    const greedy = replay(day, options());
    const batch = replay(
      day,
      options({ batch: { enabled: true, intervalSeconds: 15, maxJobs: 50 } }),
    );
    expect(batch.emptyKm).toBeLessThan(greedy.emptyKm);
    expect(batch.assigned).toBe(2);
  });

  it('is deterministic for a generated day, and assigns what couriers can reach', () => {
    const input = {
      centre: P1,
      radiusKm: 4,
      couriers: 8,
      orders: 60,
      sellers: 5,
      hours: 3,
      startMs: T0,
      seed: 7,
    };
    const first = replay(generateDay(input), options());
    expect(replay(generateDay(input), options())).toEqual(first);
    expect(first.orders).toBe(60);
    expect(first.assigned).toBe(60);
  });
});
