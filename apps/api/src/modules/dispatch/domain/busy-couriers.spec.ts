import { geoPoint, type GeoPoint, type Id } from '@mondapac-drive/shared-kernel';
import { AU, ZZ, dispatchSettings } from '../../../../test/support/dispatch-markets';
import { straightLineMetres } from './route-planning';
import {
  busyActs,
  busyCandidate,
  type CarriedJob,
  type SoonFreeSettings,
  type StackingSettings,
} from './busy-couriers';

const deliveryId = '0190a000-0000-7000-8000-0000000000e1' as Id<'Delivery'>;
const pickup = geoPoint(-27.47, 153.02);
/** About 30 km/h in a straight line. */
const seconds = (from: GeoPoint, to: GeoPoint) => straightLineMetres(from, to) / (30 / 3.6);
const north = (point: GeoPoint, metres: number) =>
  geoPoint(point.lat + metres / 111_000, point.lng);

const carried = (overrides: Partial<CarriedJob> = {}): CarriedJob => ({
  deliveryId,
  pickedUp: false,
  onDemand: true,
  pickup,
  dropoff: north(pickup, 3000),
  temperature: 'ambient',
  ...overrides,
});

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('busy couriers in %s (handoff 82)', (_code, marketId) => {
  const smart = dispatchSettings.get(marketId).smart;
  const on = {
    soonFree: { ...smart.soonFree, state: 'on' } as SoonFreeSettings,
    stacking: { ...smart.stacking, state: 'on' } as StackingSettings,
  };
  const ask = (
    jobs: readonly CarriedJob[],
    overrides: Partial<Parameters<typeof busyCandidate>[0]> = {},
  ) =>
    busyCandidate({
      position: north(pickup, -500),
      jobs,
      pickup,
      newOnDemand: true,
      ...on,
      serviceSeconds: 240,
      seconds,
      metres: straightLineMetres,
      ...overrides,
    });

  it('stacks a second on-demand job from the same pickup', () => {
    const answer = ask([carried()]);
    expect(answer).toMatchObject({ kind: 'stacked', withDeliveryId: deliveryId, carrying: 1 });
    // Same place: the detour is the extra pickup time only.
    expect(answer?.detourSeconds).toBe(on.stacking.pickupExtraMinutes * 60);
  });

  it('stacks from a nearby pickup within the radius, not beyond it', () => {
    const near = north(pickup, on.stacking.pickupRadiusMetres - 50);
    const far = north(pickup, on.stacking.pickupRadiusMetres + 200);
    expect(ask([carried()], { pickup: near })?.kind).toBe('stacked');
    expect(ask([carried()], { pickup: far })).toBeUndefined();
  });

  it('refuses a stack whose detour passes the cap', () => {
    const answer = ask([carried()], {
      stacking: { ...on.stacking, detourMaxMinutes: 1, pickupExtraMinutes: 2 },
    });
    expect(answer).toBeUndefined();
  });

  it('never stacks a scheduled job, a picked-up job, or past the most orders', () => {
    expect(ask([carried()], { newOnDemand: false })).toBeUndefined();
    expect(ask([carried({ onDemand: false })])).toBeUndefined();
    expect(
      ask([carried(), carried()], { stacking: { ...on.stacking, maxOrders: 2 } }),
    ).toBeUndefined();
    expect(ask([carried()], { stacking: { ...on.stacking, maxOrders: 1 } })).toBeUndefined();
  });

  it('counts a courier about to finish from after their drop-off', () => {
    const dropoff = north(pickup, 1000);
    const answer = ask([carried({ pickedUp: true, dropoff })], {
      position: north(pickup, 1500),
    });
    expect(answer?.kind).toBe('soon-free');
    const expected = seconds(north(pickup, 1500), dropoff) + 240 + seconds(dropoff, pickup);
    expect(answer?.etaSeconds).toBe(Math.round(expected));
  });

  it('does not count a courier whose drop-off is too far, or who carries two jobs', () => {
    const farDrop = north(pickup, 20_000);
    expect(
      ask([carried({ pickedUp: true, dropoff: farDrop })], { position: pickup }),
    ).toBeUndefined();
    expect(
      ask([carried({ pickedUp: true }), carried({ pickedUp: true })], { position: pickup }),
    ).toBeUndefined();
  });

  it('answers nothing with both features off', () => {
    expect(
      ask([carried()], {
        soonFree: { ...on.soonFree, state: 'off' },
        stacking: { ...on.stacking, state: 'off' },
      }),
    ).toBeUndefined();
  });

  it('acts only for a feature that is on', () => {
    const shadow = {
      soonFree: { ...on.soonFree, state: 'shadow' as const },
      stacking: { ...on.stacking, state: 'on' as const },
    };
    expect(busyActs('stacked', shadow)).toBe(true);
    expect(busyActs('soon-free', shadow)).toBe(false);
  });
});
