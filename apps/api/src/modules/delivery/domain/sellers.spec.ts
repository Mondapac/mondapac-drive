import { Temporal } from '@mondapac-drive/shared-kernel';
import { AU, markets, ZZ } from '../../../../test/support/delivery-markets';
import type { DeliveryHistoryEntry } from './delivery';
import type { DeliveryStatus } from './delivery-status';
import { DeliveryDomainError } from './errors';
import {
  assertProfileVersion,
  failureRatePercent,
  groupBySeller,
  isLatePickup,
  latePickupsOf,
  profileText,
  sellerDays,
  sellerKeyOf,
  sellerRow,
  sellerRows,
  sellerWindowStart,
  type SellerBooking,
} from './sellers';

const now = Temporal.Instant.from('2026-11-12T03:00:00Z');

function refusal(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof DeliveryDomainError) return error.code;
    throw error;
  }
  return undefined;
}

describe.each([AU, ZZ])('sellers in market %s', (marketId) => {
  const settings = markets.get(marketId);
  const threshold = settings.sellers.latePickupMinutes;
  const zone = settings.timezone;

  /** A courier who reached the pickup and waited `waitMinutes` there before picking up. */
  const waited = (waitMinutes: number, arrived: string): DeliveryHistoryEntry[] => {
    const arrivedAt = Temporal.Instant.from(arrived);
    return [
      { type: 'courier_assigned', status: 'ASSIGNED', at: arrivedAt.subtract({ minutes: 5 }) },
      { type: 'arrived_at_pickup', status: 'AT_PICKUP', at: arrivedAt },
      { type: 'picked_up', status: 'PICKED_UP', at: arrivedAt.add({ minutes: waitMinutes }) },
    ];
  };

  let n = 0;
  const booking = (
    contactName: string,
    status: DeliveryStatus,
    createdAt: string,
    history: DeliveryHistoryEntry[] = [],
    address = '1 Example St',
  ): SellerBooking => {
    n += 1;
    return {
      deliveryId: `d-${n}`,
      number: n,
      externalReference: `ref-${n}`,
      status,
      createdAt: Temporal.Instant.from(createdAt),
      contactName,
      pickupAddress: address,
      pickupSuburb: 'Brisbane City',
      pickupPostcode: '4000',
      history,
    };
  };

  it('keys a seller by its pickup contact, trimmed and lower case', () => {
    expect(sellerKeyOf('  Halal Butcher ')).toBe('halal butcher');
    expect(sellerKeyOf('   ')).toBe('');
    const groups = groupBySeller([
      booking('Halal Butcher', 'DELIVERED', '2026-11-10T01:00:00Z'),
      booking('halal butcher ', 'DELIVERED', '2026-11-10T02:00:00Z'),
      booking('   ', 'DELIVERED', '2026-11-10T03:00:00Z'),
    ]);
    expect([...groups.keys()]).toEqual(['halal butcher']);
    expect(groups.get('halal butcher')).toHaveLength(2);
  });

  it('rates failures as failed over delivered plus failed, half up, 0 when none', () => {
    expect(failureRatePercent(0, 0)).toBe(0);
    expect(failureRatePercent(3, 0)).toBe(0);
    expect(failureRatePercent(0, 2)).toBe(100);
    expect(failureRatePercent(2, 1)).toBe(33);
    expect(failureRatePercent(1, 2)).toBe(67);
    expect(failureRatePercent(7, 1)).toBe(13); // 12.5 rounds up
  });

  it('calls a pickup late when the courier waited longer than the Market threshold', () => {
    expect(isLatePickup(threshold * 60, threshold)).toBe(false);
    expect(isLatePickup(threshold * 60 + 1, threshold)).toBe(true);
    const onTime = booking(
      'A',
      'DELIVERED',
      '2026-11-10T01:00:00Z',
      waited(threshold, '2026-11-10T01:10:00Z'),
    );
    const late = booking(
      'A',
      'DELIVERED',
      '2026-11-10T02:00:00Z',
      waited(threshold + 1, '2026-11-10T02:10:00Z'),
    );
    const found = latePickupsOf([onTime, late], threshold, now);
    expect(found.map((l) => l.deliveryId)).toEqual([late.deliveryId]);
    expect(found[0]?.waitedMinutes).toBe(threshold + 1);
    expect(found[0]?.at.toString()).toBe('2026-11-10T02:10:00Z');
  });

  it('counts a courier still waiting at the pickup up to now', () => {
    const waiting = booking('A', 'AT_PICKUP', '2026-11-12T02:00:00Z', [
      {
        type: 'courier_assigned',
        status: 'ASSIGNED',
        at: Temporal.Instant.from('2026-11-12T02:30:00Z'),
      },
      {
        type: 'arrived_at_pickup',
        status: 'AT_PICKUP',
        at: Temporal.Instant.from('2026-11-12T02:40:00Z'),
      },
    ]);
    expect(latePickupsOf([waiting], threshold, now)[0]?.waitedMinutes).toBe(20);
  });

  it('sums a seller: outcomes, failure rate, late pickups, and names it by its latest booking', () => {
    const bookings = [
      booking(
        'Halal Butcher',
        'DELIVERED',
        '2026-11-10T01:00:00Z',
        waited(threshold + 5, '2026-11-10T01:10:00Z'),
        'Old Rd',
      ),
      booking('Halal Butcher', 'DELIVERY_FAILED', '2026-11-11T01:00:00Z'),
      booking('HALAL BUTCHER ', 'RETURNED', '2026-11-11T05:00:00Z', [], 'New Rd'),
      booking('halal butcher', 'CANCELLED', '2026-11-09T01:00:00Z'),
      booking('Halal Butcher', 'DELIVERED', '2026-11-08T01:00:00Z'),
      booking('Fresh Fish', 'DELIVERED', '2026-11-11T01:00:00Z'),
    ];
    const rows = sellerRows(bookings, undefined, threshold, now);
    expect(rows.map((r) => r.sellerKey)).toEqual(['halal butcher', 'fresh fish']);
    expect(rows[0]).toMatchObject({
      name: 'HALAL BUTCHER',
      pickupAddress: 'New Rd',
      deliveries: 5,
      delivered: 2,
      failed: 2,
      cancelled: 1,
      failureRatePercent: 50,
      latePickups: 1,
    });
    expect(rows[0]?.lastBookedAt.toString()).toBe('2026-11-11T05:00:00Z');
    expect(rows[1]).toMatchObject({ deliveries: 1, failureRatePercent: 0, latePickups: 0 });
  });

  it('orders by deliveries, then name, filters by part of the key and caps at 500', () => {
    const bookings = [
      booking('Beta', 'DELIVERED', '2026-11-10T01:00:00Z'),
      booking('Alpha', 'DELIVERED', '2026-11-10T01:00:00Z'),
      booking('Gamma', 'DELIVERED', '2026-11-10T01:00:00Z'),
      booking('Gamma', 'DELIVERED', '2026-11-10T02:00:00Z'),
    ];
    expect(sellerRows(bookings, undefined, threshold, now).map((r) => r.name)).toEqual([
      'Gamma',
      'Alpha',
      'Beta',
    ]);
    expect(sellerRows(bookings, 'mm', threshold, now).map((r) => r.name)).toEqual(['Gamma']);
    const many = Array.from({ length: 520 }, (_, i) =>
      booking(`Seller ${String(i).padStart(3, '0')}`, 'DELIVERED', '2026-11-10T01:00:00Z'),
    );
    expect(sellerRows(many, undefined, threshold, now)).toHaveLength(500);
  });

  it('finds one seller by its exact key, not by a longer name containing it', () => {
    const bookings = [
      booking('Fish', 'DELIVERED', '2026-11-10T01:00:00Z'),
      booking('Fish Market', 'DELIVERED', '2026-11-10T01:00:00Z'),
    ];
    expect(sellerRow('fish', bookings, threshold, now)?.deliveries).toBe(1);
    expect(sellerRow('nobody', bookings, threshold, now)).toBeUndefined();
  });

  it('reads the window as whole days of the Market zone, today included', () => {
    const start = sellerWindowStart(7, now, zone);
    const first = start.toZonedDateTimeISO(zone);
    expect(first.hour).toBe(0);
    expect(first.toPlainDate().toString()).toBe(
      now.toZonedDateTimeISO(zone).toPlainDate().subtract({ days: 6 }).toString(),
    );
  });

  it('fills every day of the range, bucketing bookings by their day in the Market zone', () => {
    const today = now.toZonedDateTimeISO(zone).toPlainDate();
    const atNoon = (day: Temporal.PlainDate) =>
      day.toZonedDateTime({ timeZone: zone, plainTime: '12:00' }).toInstant().toString();
    const bookings = [
      booking('A', 'DELIVERED', atNoon(today)),
      booking('A', 'DELIVERY_FAILED', atNoon(today)),
      booking(
        'A',
        'DELIVERED',
        atNoon(today.subtract({ days: 2 })),
        waited(threshold + 3, atNoon(today.subtract({ days: 2 }))),
      ),
      booking('A', 'DELIVERED', atNoon(today.subtract({ days: 30 }))),
    ];
    const days = sellerDays(bookings, 7, threshold, now, zone);
    expect(days).toHaveLength(7);
    expect(days.at(-1)).toEqual({
      day: today.toString(),
      deliveries: 2,
      failed: 1,
      latePickups: 0,
    });
    expect(days.at(-3)).toEqual({
      day: today.subtract({ days: 2 }).toString(),
      deliveries: 1,
      failed: 0,
      latePickups: 1,
    });
    expect(days[0]?.day).toBe(today.subtract({ days: 6 }).toString());
    expect(days.reduce((sum, d) => sum + d.deliveries, 0)).toBe(3);
  });

  it('keeps profile text trimmed, blank as none, and checks the version', () => {
    expect(profileText('  09:00-17:00 ')).toBe('09:00-17:00');
    expect(profileText('   ')).toBeNull();
    expect(profileText(null)).toBeNull();
    expect(profileText(undefined)).toBeNull();
    expect(refusal(() => assertProfileVersion(undefined, 0))).toBeUndefined();
    expect(refusal(() => assertProfileVersion(undefined, 1))).toBe('seller.version-conflict');
    expect(refusal(() => assertProfileVersion({ version: 3 }, 3))).toBeUndefined();
    expect(refusal(() => assertProfileVersion({ version: 3 }, 0))).toBe('seller.version-conflict');
    expect(refusal(() => assertProfileVersion({ version: 3 }, 2))).toBe('seller.version-conflict');
  });
});
