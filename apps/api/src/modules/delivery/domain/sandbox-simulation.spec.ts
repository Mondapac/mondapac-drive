import { geoPoint, Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AU, markets, ZZ } from '../../../../test/support/delivery-markets';
import { applyDeliveryEvent, createDelivery, type DeliveryState } from './delivery';
import { DeliveryDomainError } from './errors';
import { parcel, type Temperature } from './parcel';
import { priceDelivery } from './pricing';
import { simulatedEvent } from './sandbox-simulation';

const at = Temporal.Instant.from('2027-01-01T00:00:00Z');
const stop = {
  address: '1 Example St',
  postcode: '4000',
  point: geoPoint(-27.47, 153.02),
  contactName: 'Sam',
  contactPhone: '+61 400 000 000',
};

function newDelivery(marketId: typeof AU, temperature: Temperature): DeliveryState {
  const p = parcel(5000, 20, temperature);
  return createDelivery({
    id: '0190a000-0000-7000-8000-000000000104' as Id<'Delivery'>,
    marketId,
    merchantId: 'm1',
    externalReference: 'shop-1',
    serviceAreaCode: 'area',
    pickup: stop,
    dropoff: stop,
    parcel: p,
    mode: 'on_demand',
    quote: priceDelivery(markets.get(marketId), {
      parcel: p,
      distanceMetres: 3000,
      mode: 'on_demand',
    }),
    createdAt: at,
  });
}

describe('sandbox courier simulation', () => {
  it('is refused in AU, whose file allows no sandbox', () => {
    const settings = markets.get(AU);
    expect(settings.sandboxCourierId).toBeUndefined();
    expect(() => simulatedEvent(newDelivery(AU, 'ambient'), 'next', settings)).toThrow(
      DeliveryDomainError,
    );
  });

  it.each(['ambient', 'chilled', 'frozen'] as const)(
    'walks a %s delivery in the ZZ sandbox from dispatch to delivered',
    (temperature) => {
      const settings = markets.get(ZZ);
      expect(settings.sandboxCourierId).toBeDefined();
      let delivery = newDelivery(ZZ, temperature);
      const seen: string[] = [];
      while (delivery.status !== 'DELIVERED') {
        const event = simulatedEvent(delivery, 'next', settings);
        delivery = applyDeliveryEvent(delivery, event, at, settings);
        seen.push(delivery.status);
      }
      expect(seen).toEqual(['ASSIGNED', 'AT_PICKUP', 'PICKED_UP', 'AT_DROPOFF', 'DELIVERED']);
      expect(delivery.courierId).toBe(settings.sandboxCourierId);
      expect(() => simulatedEvent(delivery, 'next', settings)).toThrow(/Nothing is left/u);
    },
  );

  it('fails at the door only once the parcel is picked up', () => {
    const settings = markets.get(ZZ);
    let delivery = newDelivery(ZZ, 'ambient');
    expect(() => simulatedEvent(delivery, 'fail', settings)).toThrow(/picked up/u);
    for (let i = 0; i < 3; i += 1) {
      delivery = applyDeliveryEvent(
        delivery,
        simulatedEvent(delivery, 'next', settings),
        at,
        settings,
      );
    }
    const failed = applyDeliveryEvent(
      delivery,
      simulatedEvent(delivery, 'fail', settings),
      at,
      settings,
    );
    expect(failed.status).toBe('DELIVERY_FAILED');
  });
});
