import { geoPoint, type Id } from '@mondapac-drive/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac-drive/shared-kernel/testing';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKETS } from '../../../../../test/support/test-config';
import {
  directUnitOfWork,
  InMemoryTrackingRepository,
  newClock,
} from '../../../../../test/support/tracking-markets';
import { startTracking } from '../../domain/tracked-delivery';
import { InMemoryLivePositionStore } from '../../infrastructure/in-memory-live-position-store';
import { PositionAtTime } from './position-at-time.use-case';
import { FindStopPresence } from './stop-presence.use-case';

const PICKUP = geoPoint(-27.4, 153.0);
const DROPOFF = geoPoint(-27.5, 153.05);
const delivery = '0195f000-0000-7000-8000-000000000001' as Id<'Delivery'>;

describe.each(TEST_MARKETS)('stop presence and past positions in %s', (code) => {
  const market = testMarketContext(code, 'platform');
  const system = testCallContext(market, 'system', 'tracking-presence-0001');

  async function setup() {
    const clock = newClock();
    const tracking = new InMemoryTrackingRepository();
    const positions = new InMemoryLivePositionStore(clock);
    await tracking.saveDelivery(
      market,
      startTracking(
        {
          deliveryId: delivery,
          pickup: PICKUP,
          dropoff: DROPOFF,
          status: 'PICKED_UP',
          courierId: 'c1',
        },
        clock.now(),
      ),
    );
    const deps = { tracking, positions, unitOfWork: directUnitOfWork };
    return {
      clock,
      tracking,
      positions,
      presence: new FindStopPresence(openGate(), deps),
      past: new PositionAtTime(openGate(), deps),
    };
  }

  it('answers the stop a courier heads to, with their live position', async () => {
    const s = await setup();
    await s.positions.save(
      market,
      { courierId: 'c1', point: DROPOFF, accuracyMetres: 8, recordedAt: s.clock.now() },
      60,
    );
    expect(await s.presence.execute(system, {})).toMatchObject({
      ok: true,
      value: [{ stop: 'dropoff', arrived: false, stopPoint: DROPOFF }],
    });
  });

  it('answers the nearest breadcrumb within two minutes of that courier', async () => {
    const s = await setup();
    const crumb = (seconds: number, lat: number, courierId = 'c1') => ({
      deliveryId: delivery,
      courierId,
      point: geoPoint(lat, 153),
      accuracyMetres: 5,
      recordedAt: s.clock.now().add({ seconds }),
    });
    await s.tracking.appendBreadcrumbs(market, [
      crumb(-90, -27.1),
      crumb(20, -27.2),
      crumb(5, -27.3, 'c2'),
    ]);
    const ask = (at = s.clock.now()) =>
      s.past.execute(system, { deliveryId: delivery, courierId: 'c1', at });
    expect(await ask()).toMatchObject({ ok: true, value: { point: { lat: -27.2 } } });
    expect(await ask(s.clock.now().add({ seconds: 900 }))).toEqual({ ok: true, value: null });
  });

  it('is for the system only', async () => {
    const s = await setup();
    await expectSystemOnly(code, (context) => s.presence.execute(context, {}));
  });
});
