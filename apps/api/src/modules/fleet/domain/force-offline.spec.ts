import {
  asDeclared,
  eligibleApplicant,
  fleetRules,
  nextId,
  T0,
} from '../../../../test/support/fleet-markets';
import { TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { approveCourier, changeShift, forceOffline, type CourierState } from './courier';
import { FORCE_OFFLINE_REASONS } from './courier-state';

const code = (code: string) => expect.objectContaining({ code }) as Error;

describe.each(TEST_MARKET_IDS)('forcing a courier offline in market %s', (marketId) => {
  const rules = fleetRules.get(marketId);
  const later = T0.add({ minutes: 5 });

  function online(employmentType: 'employee' | 'contractor' = 'contractor'): CourierState {
    const { courier } = eligibleApplicant({ marketId, employmentType });
    const active = approveCourier(courier, asDeclared(courier), rules, T0).courier;
    return changeShift(active, 'online', rules, T0).courier;
  }

  it('moves the shift to offline, marks why and when, and publishes the offline event', () => {
    const courier = online();
    const forced = forceOffline(courier, 'vehicle-problem', later);

    expect(forced.courier).toMatchObject({
      shift: 'offline',
      version: courier.version + 1,
      forcedOffline: { reason: 'vehicle-problem', at: later },
    });
    expect(forced.events).toHaveLength(1);
    expect(forced.events[0]).toMatchObject({
      type: 'fleet.courier-went-offline.v1',
      aggregateVersion: courier.version + 1,
      payload: { courierId: courier.id, cause: 'courier' },
    });
  });

  it('also ends a pause', () => {
    const paused = changeShift(online(), 'paused', rules, T0).courier;
    expect(forceOffline(paused, 'shift-ended', later).courier.shift).toBe('offline');
  });

  it('leaves a courier who is already offline as they are', () => {
    const offline = forceOffline(online(), 'other', later).courier;
    const again = forceOffline(offline, 'conduct', later.add({ minutes: 1 }));

    expect(again.courier).toBe(offline);
    expect(again.events).toEqual([]);
    expect(again.courier.forcedOffline).toMatchObject({ reason: 'other', at: later });
  });

  it('refuses while the courier carries a delivery', () => {
    const carrying: CourierState = { ...online(), activeDeliveryId: nextId<'Delivery'>() };
    expect(() => forceOffline(carrying, 'conduct', later)).toThrow(
      code('fleet.shift.active-delivery'),
    );
  });

  it('refuses a courier who is not active, and an unknown reason', () => {
    const { courier } = eligibleApplicant({ marketId });
    expect(() => forceOffline(courier, 'other', later)).toThrow(code('fleet.courier.not-active'));
    expect(() => forceOffline(online(), 'because' as never, later)).toThrow(
      code('fleet.shift.force-reason-unknown'),
    );
  });

  it('clears the mark when the courier next goes online', () => {
    const forced = forceOffline(online(), 'document-expired', later).courier;
    const back = changeShift(forced, 'online', rules, later.add({ minutes: 10 })).courier;

    expect(back.forcedOffline).toBeUndefined();
    expect(back.shift).toBe('online');
  });

  it('knows the reasons the contract names', () => {
    expect([...FORCE_OFFLINE_REASONS]).toEqual([
      'shift-ended',
      'vehicle-problem',
      'document-expired',
      'conduct',
      'other',
    ]);
  });
});
