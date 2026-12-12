import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { courier, courierId, requirements } from '../../../../test/support/dispatch-markets';
import { suggestCouriers } from './board';
import type { DispatchJob, Offer } from './dispatch-job';

const NOW = Temporal.Instant.from('2026-12-12T08:00:00Z');

function job(overrides: Partial<DispatchJob> = {}): DispatchJob {
  return {
    id: '0190a000-0000-7000-8000-0000000000a1' as Id<'DispatchJob'>,
    marketId: 'AU' as never,
    deliveryId: '0190a000-0000-7000-8000-0000000000d1' as Id<'Delivery'>,
    requirements: requirements(),
    status: 'OFFERING',
    opensAt: NOW,
    round: 1,
    offers: [],
    excludedCourierIds: [],
    deliveryVersion: 1,
    createdAt: NOW,
    version: 1,
    ...overrides,
  };
}

function offer(n: number, status: Offer['status']): Offer {
  return {
    id: `0190a000-0000-7000-8000-0000000001${n.toString().padStart(2, '0')}` as never,
    courierId: courierId(n),
    vehicle: 'car',
    round: 1,
    sentAt: NOW,
    expiresAt: NOW.add({ seconds: 30 }),
    status,
  };
}

describe('suggestCouriers (dispatch board, handoff 63)', () => {
  const options = { searchRadiusMetres: 8000, limit: 5 };

  it('ranks nearest first and keeps declined and offered couriers, marked', () => {
    const suggestions = suggestCouriers(
      job({ offers: [offer(1, 'DECLINED'), offer(2, 'PENDING')] }),
      [courier(1), courier(2), courier(3)],
      [
        { courierId: courierId(1), distanceMetres: 900 },
        { courierId: courierId(2), distanceMetres: 1200 },
        { courierId: courierId(3), distanceMetres: 400 },
      ],
      options,
    );

    expect(suggestions.map((s) => [s.courierId, s.declined, s.offeredNow])).toEqual([
      [courierId(3), false, false],
      [courierId(1), true, false],
      [courierId(2), false, true],
    ]);
    expect(suggestions[0]).toMatchObject({ vehicle: 'car', coldBox: true, distanceMetres: 400 });
  });

  it('leaves out the assigned courier, the far, the unfit and those over the limit', () => {
    const ambientBike = courier(4, {
      vehicle: {
        type: 'bicycle',
        maxWeightGrams: 8000,
        maxVolumeLitres: 40,
        temperatures: ['ambient'],
      },
    });
    const assigned = job({
      status: 'ASSIGNED',
      assignment: { courierId: courierId(1), vehicle: 'car', method: 'manual', at: NOW },
    });
    const nearby = [1, 2, 3, 4, 5, 6].map((n) => ({
      courierId: courierId(n),
      distanceMetres: n === 5 ? 9000 : n * 100,
    }));
    const available = [courier(1), courier(2), courier(3), ambientBike, courier(5), courier(6)];

    const suggestions = suggestCouriers(assigned, available, nearby, { ...options, limit: 2 });

    expect(suggestions.map((s) => s.courierId)).toEqual([courierId(2), courierId(3)]);
  });

  it('marks a courier whose vehicle keeps only ambient goods as without a cold box', () => {
    const ambient = courier(7, {
      vehicle: {
        type: 'car',
        maxWeightGrams: 50_000,
        maxVolumeLitres: 300,
        temperatures: ['ambient'],
      },
    });
    const [only] = suggestCouriers(
      job({ requirements: requirements({ temperature: 'ambient' }) }),
      [ambient],
      [{ courierId: courierId(7), distanceMetres: 100 }],
      options,
    );
    expect(only?.coldBox).toBe(false);
  });
});
