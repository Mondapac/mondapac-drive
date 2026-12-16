import { parseId, type GeoPoint, type Id } from '@mondapac-drive/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac-drive/shared-kernel/testing';
import { notificationSettings } from '../../../../../test/support/notifications-markets';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKETS, testMarketId } from '../../../../../test/support/test-config';
import {
  directUnitOfWork,
  InMemoryTrackingRepository,
  newClock,
} from '../../../../../test/support/tracking-markets';
import { startTracking, type TrackedStatus } from '../../domain/tracked-delivery';
import { InMemoryLivePositionStore } from '../../infrastructure/in-memory-live-position-store';
import {
  ARRIVING_PAGE,
  ARRIVING_SCAN_LIMIT,
  FindArrivingDeliveries,
} from './find-arriving-deliveries.use-case';

const PICKUP: GeoPoint = { lat: -27.4, lng: 153.0 };
const DROPOFF: GeoPoint = { lat: -27.5, lng: 153.05 };
/** A point `metres` north of the drop-off (about 111 195 m per degree of latitude). */
const north = (metres: number): GeoPoint => ({
  lat: DROPOFF.lat + metres / 111_195,
  lng: DROPOFF.lng,
});

const deliveryId = (n: number): Id<'Delivery'> => {
  const parsed = parseId(`0195f000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<'Delivery'>;
};

describe.each(TEST_MARKETS)('finding arriving deliveries in %s', (code) => {
  const market = testMarketContext(code, 'platform');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'platform');
  const system = testCallContext(market, 'system', 'tracking-arriving-0001');
  const radius = notificationSettings.get(testMarketId(code)).sms.arriving.radiusMetres;

  function setup() {
    const clock = newClock();
    const tracking = new InMemoryTrackingRepository();
    const positions = new InMemoryLivePositionStore(clock);
    const find = new FindArrivingDeliveries(openGate(), {
      tracking,
      positions,
      unitOfWork: directUnitOfWork,
    });
    const track = async (
      n: number,
      status: TrackedStatus,
      courierId: string | undefined,
      at = market,
    ) => {
      await tracking.saveDelivery(
        at,
        startTracking(
          {
            deliveryId: deliveryId(n),
            pickup: PICKUP,
            dropoff: DROPOFF,
            status,
            ...(courierId === undefined ? {} : { courierId }),
          },
          clock.now(),
        ),
      );
    };
    const courierAt = (courierId: string, point: GeoPoint, at = market) =>
      positions.save(at, { courierId, point, accuracyMetres: 10, recordedAt: clock.now() }, 120);
    return { clock, tracking, positions, find, track, courierAt };
  }

  it('answers only the picked-up deliveries whose courier is within the radius', async () => {
    const s = setup();
    await s.track(1, 'PICKED_UP', 'near');
    await s.track(2, 'PICKED_UP', 'far');
    await s.track(3, 'AT_DROPOFF', 'near-too');
    await s.track(4, 'ASSIGNED', 'near-three');
    await s.track(5, 'PICKED_UP', 'offline');
    await s.courierAt('near', north(radius - 20));
    await s.courierAt('far', north(radius + 200));
    await s.courierAt('near-too', DROPOFF);
    await s.courierAt('near-three', DROPOFF);
    expect(await s.find.execute(system, { radiusMetres: radius })).toEqual({
      ok: true,
      value: { deliveryIds: [deliveryId(1)], scanned: 3 },
    });
  });

  it("keeps to the caller's Market", async () => {
    const s = setup();
    await s.track(1, 'PICKED_UP', 'near', other);
    await s.courierAt('near', DROPOFF, other);
    await s.courierAt('near', DROPOFF);
    expect(await s.find.execute(system, { radiusMetres: radius })).toEqual({
      ok: true,
      value: { deliveryIds: [], scanned: 0 },
    });
  });

  it('reads the running deliveries page by page, up to the scan limit', async () => {
    const s = setup();
    const calls: (string | undefined)[] = [];
    const read = s.tracking.pickedUpDeliveries.bind(s.tracking);
    s.tracking.pickedUpDeliveries = (at, after, limit) => {
      calls.push(after);
      return read(at, after, limit);
    };
    const count = ARRIVING_PAGE * 2 + 5;
    for (let n = 1; n <= count; n += 1) await s.track(n, 'PICKED_UP', `courier-${n}`);
    await s.courierAt(`courier-${count}`, DROPOFF);
    const found = await s.find.execute(system, { radiusMetres: radius });
    expect(found).toEqual({
      ok: true,
      value: { deliveryIds: [deliveryId(count)], scanned: count },
    });
    expect(calls).toEqual([undefined, deliveryId(ARRIVING_PAGE), deliveryId(ARRIVING_PAGE * 2)]);
    expect(ARRIVING_SCAN_LIMIT).toBeGreaterThan(count);
  });

  it.each([0, -5, 2.5, 50_001, Number.NaN])('refuses a radius of %s', async (radiusMetres) => {
    expect(await setup().find.execute(system, { radiusMetres })).toMatchObject({
      ok: false,
      error: { code: 'tracking.radius-invalid' },
    });
  });

  it('is for the system actor only', async () => {
    const s = setup();
    await expectSystemOnly(code, (context) => s.find.execute(context, { radiusMetres: radius }));
  });
});
