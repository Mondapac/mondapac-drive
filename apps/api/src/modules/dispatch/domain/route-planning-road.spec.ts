import { geoPoint, Temporal, type Id } from '@mondapac-drive/shared-kernel';
import {
  estimateRoute,
  orderVisits,
  pointsOf,
  straightLineMetres,
  straightTravel,
  tableTravel,
  type PlanParcel,
} from './route-planning';

// Handoff 83: ordering and estimates on road tables, with the straight line wherever a table
// has no answer.

const settings = { roadFactor: 1.5, averageSpeedKmh: 30, serviceMinutesPerStop: 2 };
const start = Temporal.Instant.from('2026-12-16T00:00:00Z');
const pickup = geoPoint(-27.47, 153.02);
const parcel = (n: number, lng: number): PlanParcel => ({
  deliveryId: `0190a000-0000-7000-8000-00000000000${n}` as Id<'Delivery'>,
  serviceAreaCode: 'area-1',
  pickup,
  dropoff: geoPoint(-27.47, lng),
  minimumVehicle: 'car',
  weightGrams: 1,
  volumeLitres: 1,
  temperature: 'ambient',
  window: { start, end: start.add({ hours: 3 }) },
});
const near = parcel(1, 153.021);
const far = parcel(2, 153.03);

describe('road travel (handoff 83)', () => {
  it('straight travel is the straight line times the road factor at the average speed', () => {
    const leg = straightTravel(settings).leg(pickup, far.dropoff);
    const metres = straightLineMetres(pickup, far.dropoff) * 1.5;
    expect(leg.metres).toBeCloseTo(metres, 6);
    expect(leg.minutes).toBeCloseTo(metres / 500, 6);
  });

  it('a table answers its own legs and falls back for the others', () => {
    const points = [pickup, far.dropoff];
    const travel = tableTravel(
      [
        {
          points,
          seconds: [
            [0, 120],
            [null, 0],
          ],
          metres: [
            [0, 900],
            [900, 0],
          ],
        },
      ],
      straightTravel(settings),
    );
    expect(travel.source).toBe('road');
    expect(travel.leg(pickup, far.dropoff)).toEqual({ minutes: 2, metres: 900 });
    // No road found that way, and a point the table does not hold: straight.
    expect(travel.leg(far.dropoff, pickup)).toEqual(
      straightTravel(settings).leg(far.dropoff, pickup),
    );
    expect(travel.leg(pickup, near.dropoff)).toEqual(
      straightTravel(settings).leg(pickup, near.dropoff),
    );
    expect(travel.leg(pickup, pickup)).toEqual({ minutes: 0, metres: 0 });
  });

  it('orders on road minutes, which may differ from the straight line', () => {
    const points = pointsOf([near, far]);
    expect(points).toHaveLength(3);
    // On roads the far drop-off is a minute away and the near one ten (a river between).
    const minutes = (a: number, b: number) =>
      a === b ? 0 : [a, b].includes(2) && [a, b].includes(0) ? 60 : 600;
    const travel = tableTravel(
      [
        {
          points,
          seconds: points.map((_, a) => points.map((_, b) => minutes(a, b))),
          metres: points.map((_, a) => points.map((_, b) => minutes(a, b) * 10)),
        },
      ],
      straightTravel(settings),
    );
    const drops = (visits: { deliveryId: string; kind: string }[]) =>
      visits.filter((v) => v.kind === 'dropoff').map((v) => v.deliveryId);
    expect(drops(orderVisits([near, far]))).toEqual([near.deliveryId, far.deliveryId]);
    const road = orderVisits([near, far], travel);
    expect(drops(road)).toEqual([far.deliveryId, near.deliveryId]);
    const estimate = estimateRoute([near, far], road, start, settings, travel);
    expect(estimate.source).toBe('road');
    // Pickups together (0), far (1 min), near (10 min), plus 4 stops of 2 minutes.
    expect(estimate.minutes).toBe(11 + 8);
    expect(estimateRoute([near, far], road, start, settings).source).toBe('straight');
  });
});
