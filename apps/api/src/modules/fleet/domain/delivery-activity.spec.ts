import { Temporal } from '@mondapac-drive/shared-kernel';
import { nextId } from '../../../../test/support/fleet-markets';
import {
  applyBooked,
  applyStatus,
  hourStartOf,
  type DeliveryActivity,
  type StatusReport,
} from './delivery-activity';

const T0 = Temporal.Instant.from('2026-12-07T01:00:00Z');
const at = (minutes: number) => T0.add({ minutes });
const deliveryId = nextId<'Delivery'>();
const ALICE = '0195f000-0000-7000-8000-00000000000a';
const BOB = '0195f000-0000-7000-8000-00000000000b';

const report = (overrides: Partial<StatusReport>): StatusReport => ({
  deliveryId,
  version: 2,
  status: 'assigned',
  courierAccountId: ALICE,
  occurredAt: at(0),
  ...overrides,
});

function run(...steps: StatusReport[]): DeliveryActivity {
  return steps.reduce<DeliveryActivity | undefined>(
    (current, step) => applyStatus(current, step),
    undefined,
  )!;
}

describe('delivery activity from delivery events', () => {
  it('follows one courier from assignment to delivery with the seconds between', () => {
    const done = run(
      report({ version: 2, status: 'assigned', occurredAt: at(0) }),
      report({ version: 3, status: 'at-pickup', occurredAt: at(4) }),
      report({ version: 4, status: 'picked-up', occurredAt: at(6) }),
      report({ version: 5, status: 'delivered', occurredAt: at(26) }),
    );

    expect(done).toMatchObject({
      courierAccountId: ALICE,
      assignedAt: at(0),
      pickedUpAt: at(6),
      deliveredAt: at(26),
      pickupSeconds: 360,
      dropSeconds: 1200,
      statusVersion: 5,
      revision: 4,
    });
  });

  it('is on time when delivered at or before the promised end, late after it', () => {
    const booked = applyBooked(undefined, {
      deliveryId,
      promisedEnd: at(26),
      occurredAt: at(-5),
    })!;
    const steps = [
      report({ version: 2, status: 'assigned', occurredAt: at(0) }),
      report({ version: 3, status: 'picked-up', occurredAt: at(6) }),
    ];
    const onTime = [...steps, report({ version: 4, status: 'delivered', occurredAt: at(26) })];
    const late = [...steps, report({ version: 4, status: 'delivered', occurredAt: at(27) })];
    const play = (all: StatusReport[]) =>
      all.reduce<DeliveryActivity>((current, step) => applyStatus(current, step), booked);

    expect(play(onTime).onTime).toBe(true);
    expect(play(late).onTime).toBe(false);
  });

  it('settles on time when the promise arrives after the delivery', () => {
    const delivered = run(
      report({ version: 2, status: 'assigned', occurredAt: at(0) }),
      report({ version: 3, status: 'delivered', occurredAt: at(20) }),
    );
    expect(delivered.onTime).toBeUndefined();

    const later = applyBooked(delivered, { deliveryId, promisedEnd: at(30), occurredAt: at(-5) })!;
    expect(later.onTime).toBe(true);
    expect(later.promisedEnd).toEqual(at(30));
  });

  it('keeps no row for a booking with no promise, and keeps the first promise', () => {
    expect(applyBooked(undefined, { deliveryId, promisedEnd: null, occurredAt: at(0) })).toBe(
      undefined,
    );
    const first = applyBooked(undefined, { deliveryId, promisedEnd: at(30), occurredAt: at(0) })!;
    expect(applyBooked(first, { deliveryId, promisedEnd: at(60), occurredAt: at(0) })).toBe(first);
  });

  it('starts again for the new courier on a reassignment', () => {
    const reassigned = run(
      report({ version: 2, status: 'assigned', occurredAt: at(0) }),
      report({ version: 3, status: 'picked-up', occurredAt: at(5) }),
      report({ version: 4, status: 'assigned', courierAccountId: null, occurredAt: at(10) }),
      report({ version: 5, status: 'assigned', courierAccountId: BOB, occurredAt: at(12) }),
      report({ version: 6, status: 'picked-up', courierAccountId: BOB, occurredAt: at(15) }),
    );

    expect(reassigned).toMatchObject({
      courierAccountId: BOB,
      assignedAt: at(12),
      pickedUpAt: at(15),
      pickupSeconds: 180,
    });
  });

  it('frees the delivery on an unassign and drops the times', () => {
    const freed = run(
      report({ version: 2, status: 'assigned', occurredAt: at(0) }),
      report({ version: 3, status: 'picked-up', occurredAt: at(5) }),
      report({ version: 4, status: 'dispatching', courierAccountId: null, occurredAt: at(8) }),
    );

    expect(freed.courierAccountId).toBeUndefined();
    expect(freed.assignedAt).toBeUndefined();
    expect(freed.pickedUpAt).toBeUndefined();
  });

  it('notes a failed attempt at the door', () => {
    const failed = run(
      report({ version: 2, status: 'assigned', occurredAt: at(0) }),
      report({ version: 3, status: 'delivery-failed', occurredAt: at(30) }),
    );
    expect(failed.failedAt).toEqual(at(30));
    expect(failed.deliveredAt).toBeUndefined();
  });

  it('ignores an older or repeated version, and a late change of courier after delivery', () => {
    const delivered = run(
      report({ version: 2, status: 'assigned', occurredAt: at(0) }),
      report({ version: 3, status: 'delivered', occurredAt: at(20) }),
    );

    expect(applyStatus(delivered, report({ version: 3, status: 'delivered' }))).toBe(delivered);
    expect(applyStatus(delivered, report({ version: 2, status: 'assigned' }))).toBe(delivered);
    const afterwards = applyStatus(
      delivered,
      report({ version: 4, status: 'returned', courierAccountId: BOB, occurredAt: at(40) }),
    );
    expect(afterwards).toMatchObject({ courierAccountId: ALICE, deliveredAt: at(20) });
  });

  it('refuses an event with no version', () => {
    expect(() => applyStatus(undefined, report({ version: 0 }))).toThrow(
      expect.objectContaining({ code: 'fleet.activity.version-invalid' }) as Error,
    );
  });

  it('buckets bookings by the UTC hour', () => {
    expect(hourStartOf(Temporal.Instant.from('2026-12-07T01:59:59.999Z'))).toBe(
      Temporal.Instant.from('2026-12-07T01:00:00Z').epochMilliseconds,
    );
  });
});
