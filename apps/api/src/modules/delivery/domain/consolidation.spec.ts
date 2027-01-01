import type { Id } from '@mondapac-drive/shared-kernel';
import { AU, markets, ZZ } from '../../../../test/support/delivery-markets';
import {
  checkOrderPart,
  positionIn,
  type ConsolidationSettings,
  type OrderPart,
} from './consolidation';
import { DeliveryDomainError } from './errors';

const HOME = { lat: -27.47, lng: 153.02 };
const NEXT_DOOR = { lat: -27.4702, lng: 153.0201 };
const ACROSS_TOWN = { lat: -27.5, lng: 153.1 };

function part(n: number, dropoff = HOME): OrderPart {
  return { deliveryId: `d${n}` as Id<'Delivery'>, dropoff, mode: 'on_demand' };
}

function codeOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof DeliveryDomainError) return error.code;
    throw error;
  }
  return undefined;
}

describe.each([[AU], [ZZ]])('multi-seller orders in %s', (marketId) => {
  const settings = markets.get(marketId).consolidation as ConsolidationSettings;

  it('lets parts join up to the pickups limit, at the same drop-off and mode', () => {
    const open = Array.from({ length: settings.maxPickups - 1 }, (_, i) => part(i + 1));
    expect(() =>
      checkOrderPart(settings, open, { dropoff: NEXT_DOOR, mode: 'on_demand' }),
    ).not.toThrow();
    const full = [...open, part(99)];
    expect(codeOf(() => checkOrderPart(settings, full, { dropoff: HOME, mode: 'on_demand' }))).toBe(
      'consolidation.too-many-pickups',
    );
  });

  it('refuses a part going elsewhere or in another mode', () => {
    expect(
      codeOf(() =>
        checkOrderPart(settings, [part(1)], { dropoff: ACROSS_TOWN, mode: 'on_demand' }),
      ),
    ).toBe('consolidation.dropoff-mismatch');
    expect(
      codeOf(() => checkOrderPart(settings, [part(1)], { dropoff: HOME, mode: 'scheduled' })),
    ).toBe('consolidation.mode-mismatch');
    expect(() =>
      checkOrderPart(settings, [], { dropoff: ACROSS_TOWN, mode: 'scheduled' }),
    ).not.toThrow();
  });

  it('tells a part its place in the order', () => {
    const parts = [part(1), part(2), part(3)];
    expect(positionIn(parts, 'd2' as Id<'Delivery'>)).toEqual({ position: 2, pickups: 3 });
    expect(positionIn(parts, 'd9' as Id<'Delivery'>)).toBeUndefined();
  });
});
