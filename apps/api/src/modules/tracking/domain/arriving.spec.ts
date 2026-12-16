import { Temporal, type GeoPoint, type Id } from '@mondapac-drive/shared-kernel';
import { TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { notificationSettings } from '../../../../test/support/notifications-markets';
import { isArriving } from './arriving';
import { straightLineMetres } from './geo-distance';
import type { LivePosition } from './live-position';
import type { TrackedDelivery } from './tracked-delivery';

const NOW = Temporal.Instant.from('2026-12-16T00:00:00Z');
const DROPOFF: GeoPoint = { lat: -27.5, lng: 153.05 };
const PICKUP: GeoPoint = { lat: -27.45, lng: 153.0 };
/** About 111 m per 0.001 degree of latitude. */
const north = (metres: number): GeoPoint => ({
  lat: DROPOFF.lat + metres / 111_195,
  lng: DROPOFF.lng,
});

const delivery = (overrides: Partial<TrackedDelivery> = {}): TrackedDelivery => ({
  deliveryId: '0195f000-0000-7000-8000-000000000001' as Id<'Delivery'>,
  status: 'PICKED_UP',
  courierId: 'courier-1',
  pickup: PICKUP,
  dropoff: DROPOFF,
  startedAt: NOW,
  updatedAt: NOW,
  version: 3,
  ...overrides,
});

const at = (point: GeoPoint, courierId = 'courier-1'): LivePosition => ({
  courierId,
  point,
  accuracyMetres: 10,
  recordedAt: NOW,
});

describe.each(TEST_MARKET_IDS)('the arriving rule in %s', (marketId) => {
  // The Market file's distance: 500 m in AU, 300 m in ZZ.
  const radius = notificationSettings.get(marketId).sms.arriving.radiusMetres;

  it('counts the courier on the radius as arriving and one metre beyond it as not', () => {
    const point = north(radius);
    const distance = straightLineMetres(point, DROPOFF);
    expect(Math.abs(distance - radius)).toBeLessThanOrEqual(1);
    expect(isArriving(delivery(), at(point), distance)).toBe(true);
    expect(isArriving(delivery(), at(point), distance - 1)).toBe(false);
    expect(isArriving(delivery(), at(north(radius - 50)), radius)).toBe(true);
    expect(isArriving(delivery(), at(north(radius + 50)), radius)).toBe(false);
  });

  it.each([
    'SCHEDULED',
    'DISPATCHING',
    'ASSIGNED',
    'AT_PICKUP',
    'AT_DROPOFF',
    'DELIVERED',
    'DELIVERY_FAILED',
    'RETURNING',
    'RETURNED',
    'CANCELLED',
  ] as const)('never counts a %s delivery', (status) => {
    expect(isArriving(delivery({ status }), at(DROPOFF), radius)).toBe(false);
  });

  it('needs a running delivery, its own courier and a position', () => {
    expect(isArriving(delivery({ endedAt: NOW }), at(DROPOFF), radius)).toBe(false);
    expect(isArriving(delivery(), at(DROPOFF, 'courier-2'), radius)).toBe(false);
    expect(isArriving(delivery(), undefined, radius)).toBe(false);
    const { courierId: _none, ...carried } = delivery();
    void _none;
    expect(isArriving(carried, at(DROPOFF), radius)).toBe(false);
  });

  it('leaves out a delivery picked up within the radius of its drop-off', () => {
    expect(isArriving(delivery({ pickup: north(radius / 2) }), at(DROPOFF), radius)).toBe(false);
  });
});
