import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AU, ZZ, courierId, dispatchSettings } from '../../../../test/support/dispatch-markets';
import { FEATURE_STATES } from '../../../platform/market-config/market-config';
import {
  chooseRescuer,
  classify,
  closeRecord,
  compareUrgency,
  dueAt,
  gainMinutes,
  mayRescueAutomatically,
  observe,
  predictArrival,
  type EtaWatchSettings,
  type Observation,
  type WatchRecord,
} from './eta-watch';

const now = Temporal.Instant.from('2026-12-31T23:00:00Z');
const delivery = (n: number) =>
  `0190d000-0000-7000-8000-${String(n).padStart(12, '0')}` as Id<'Delivery'>;

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('the delay watch in %s (handoff 96)', (_code, marketId) => {
  const settings = dispatchSettings.get(marketId);
  const rules: EtaWatchSettings = settings.etaWatch;

  it('reads its settings from the Market file, rescue state among the feature states', () => {
    expect(['off', 'on']).toContain(rules.state);
    expect(FEATURE_STATES).toContain(rules.autoRescue.state);
    expect(rules.intervalSeconds).toBeGreaterThanOrEqual(30);
  });

  it('is due at the window end when scheduled, else the target after booking', () => {
    const createdAt = now.subtract({ minutes: 10 });
    const end = now.add({ hours: 2 });
    expect(dueAt({ createdAt, window: { end } }, settings.onDemandTargetMinutes)).toEqual(end);
    expect(dueAt({ createdAt }, settings.onDemandTargetMinutes)).toEqual(
      createdAt.add({ minutes: settings.onDemandTargetMinutes }),
    );
  });

  it('predicts by phase and needs the legs it uses', () => {
    const service = { serviceMinutesPerStop: 3, unassignedAssumeMinutes: 5 };
    expect(predictArrival('to-dropoff', now, { toDropoffSeconds: 600 }, service)).toEqual(
      now.add({ seconds: 600 }),
    );
    expect(
      predictArrival(
        'to-pickup',
        now,
        { toPickupSeconds: 300, pickupToDropoffSeconds: 900 },
        service,
      ),
    ).toEqual(now.add({ seconds: 300 + 180 + 900 }));
    expect(
      predictArrival('awaiting-courier', now, { pickupToDropoffSeconds: 900 }, service),
    ).toEqual(now.add({ seconds: 300 + 180 + 900 }));
    expect(
      predictArrival('to-pickup', now, { pickupToDropoffSeconds: 900 }, service),
    ).toBeUndefined();
  });

  it('marks late past the grace, at risk inside the threshold, on track otherwise', () => {
    const due = now.add({ minutes: 30 });
    const base = { now, due, temperature: 'ambient' as const };
    const atRisk = Math.max(rules.atRiskMinutes, (30 * rules.atRiskPercent) / 100);
    expect(
      classify({ ...base, predicted: due.add({ minutes: rules.lateGraceMinutes + 1 }) }, rules),
    ).toEqual({ state: 'late', lateMinutes: rules.lateGraceMinutes + 1 });
    expect(
      classify({ ...base, predicted: due.subtract({ seconds: atRisk * 60 - 30 }) }, rules).state,
    ).toBe('at-risk');
    expect(
      classify({ ...base, predicted: due.subtract({ minutes: atRisk + 1 }) }, rules).state,
    ).toBe('on-track');
  });

  it('flags chilled and frozen goods earlier (cold-chain guard)', () => {
    const due = now.add({ hours: 2 });
    const spare = Math.round((rules.atRiskMinutes + rules.coldAtRiskMinutes) / 2);
    const predicted = due.subtract({ minutes: spare });
    const ambient = classify(
      { now, due, predicted, temperature: 'ambient' },
      { ...rules, atRiskPercent: 0 },
    );
    const frozen = classify(
      { now, due, predicted, temperature: 'frozen' },
      { ...rules, atRiskPercent: 0 },
    );
    expect(rules.coldAtRiskMinutes).toBeGreaterThan(rules.atRiskMinutes);
    expect(ambient.state).toBe('on-track');
    expect(frozen.state).toBe('at-risk');
  });

  it('without a prediction, is late only once the due time passed', () => {
    const due = now.subtract({ minutes: rules.lateGraceMinutes + 1 });
    expect(classify({ now, due, predicted: undefined, temperature: 'ambient' }, rules)).toEqual({
      state: 'late',
      lateMinutes: null,
    });
    expect(
      classify(
        { now, due: now.add({ minutes: 1 }), predicted: undefined, temperature: 'ambient' },
        rules,
      ).state,
    ).toBe('on-track');
  });
});

describe('observing a delivery over checks', () => {
  const rules: EtaWatchSettings = {
    ...dispatchSettings.get(ZZ).etaWatch,
    atRiskMinutes: 5,
    atRiskPercent: 0,
    lateGraceMinutes: 0,
    notify: { recipient: 'on', merchant: 'on', minDelayMinutes: 10 },
  };
  const seen = (predictedLateMinutes: number): Observation => ({
    deliveryId: delivery(1),
    phase: 'to-pickup',
    due: now,
    predicted: now.add({ minutes: predictedLateMinutes }),
    courierId: courierId(1),
    temperature: 'ambient',
    legSeconds: 600,
  });

  it('keeps when it went at risk, and clears it back on track', () => {
    const first = observe(undefined, seen(-2), now, rules).record;
    expect(first.state).toBe('at-risk');
    expect(first.since).toEqual(now);
    const later = now.add({ minutes: 1 });
    const second = observe(first, seen(3), later, rules).record;
    expect(second.state).toBe('late');
    expect(second.since).toEqual(now);
    expect(observe(second, seen(-20), later, rules).record.since).toBeNull();
  });

  it('tells the recipient and merchant once, only when late by the Market minutes', () => {
    const quiet = observe(undefined, seen(5), now, rules);
    expect(quiet.notice).toBeUndefined();
    const told = observe(quiet.record, seen(12), now, rules);
    expect(told.notice).toEqual({
      recipient: true,
      merchant: true,
      predictedAt: now.add({ minutes: 12 }),
      lateMinutes: 12,
    });
    expect(told.record.notifiedRecipient && told.record.notifiedMerchant).toBe(true);
    expect(observe(told.record, seen(30), now, rules).notice).toBeUndefined();
  });

  it('tells nobody when the Market turned both off, and a closed record keeps its notices', () => {
    const off = {
      ...rules,
      notify: { ...rules.notify, recipient: 'off' as const, merchant: 'off' as const },
    };
    expect(observe(undefined, seen(40), now, off).notice).toBeUndefined();
    const told = observe(undefined, seen(40), now, rules).record;
    const closed = closeRecord(told, now);
    expect(closed.closed).toBe(true);
    expect(observe(closed, seen(40), now, rules).notice).toBeUndefined();
  });
});

describe('rescue choices', () => {
  const record = (overrides: Partial<WatchRecord> = {}): WatchRecord => ({
    deliveryId: delivery(1),
    state: 'at-risk',
    phase: 'to-pickup',
    dueAt: now,
    predictedAt: now,
    courierId: courierId(1),
    temperature: 'ambient',
    legSeconds: 600,
    since: now,
    checkedAt: now,
    notifiedRecipient: false,
    notifiedMerchant: false,
    shadowRescue: null,
    lastRescue: null,
    autoRescues: 0,
    closed: false,
    ...overrides,
  });
  const job = {
    status: 'ASSIGNED',
    manualOnly: false,
    assignmentMethod: 'offer' as const,
    assignedCourierId: courierId(1),
  };

  it('picks the soonest courier saving at least the minutes, employees only when asked', () => {
    const candidates = [
      { courierId: courierId(2), etaSeconds: 1200, employed: false },
      { courierId: courierId(3), etaSeconds: 1500, employed: true },
    ];
    expect(chooseRescuer(2400, candidates, { minGainMinutes: 5, employeesOnly: false })).toEqual({
      courierId: courierId(2),
      gainMinutes: 20,
    });
    expect(chooseRescuer(2400, candidates, { minGainMinutes: 5, employeesOnly: true })).toEqual({
      courierId: courierId(3),
      gainMinutes: 15,
    });
    expect(
      chooseRescuer(1500, candidates, { minGainMinutes: 6, employeesOnly: false }),
    ).toBeUndefined();
    expect(
      chooseRescuer(null, candidates, { minGainMinutes: 1, employeesOnly: false }),
    ).toBeUndefined();
    expect(gainMinutes(600, 539)).toBe(1);
  });

  it('never undoes a dispatcher: manual only, a hand assignment, or too many moves', () => {
    const rules = { maxPerDelivery: 1 };
    expect(mayRescueAutomatically(record(), job, rules)).toBe(true);
    expect(mayRescueAutomatically(record({ state: 'on-track' }), job, rules)).toBe(false);
    expect(mayRescueAutomatically(record(), { ...job, manualOnly: true }, rules)).toBe(false);
    expect(mayRescueAutomatically(record(), { ...job, assignmentMethod: 'manual' }, rules)).toBe(
      false,
    );
    expect(mayRescueAutomatically(record({ autoRescues: 1 }), job, rules)).toBe(false);
    expect(mayRescueAutomatically(record({ phase: 'to-dropoff' }), job, rules)).toBe(false);
    // The watch's own earlier move counts as automatic, not as a dispatcher's.
    const own = record({
      autoRescues: 1,
      lastRescue: { courierId: courierId(1), at: now, method: 'automatic' },
    });
    expect(
      mayRescueAutomatically(own, { ...job, assignmentMethod: 'manual' }, { maxPerDelivery: 2 }),
    ).toBe(true);
    expect(
      mayRescueAutomatically(
        record({ phase: 'awaiting-courier' }),
        { ...job, status: 'EXHAUSTED' },
        rules,
      ),
    ).toBe(true);
  });

  it('lists cold goods first, then late, then the most late', () => {
    const late = record({
      deliveryId: delivery(1),
      state: 'late',
      predictedAt: now.add({ minutes: 5 }),
    });
    const later = record({
      deliveryId: delivery(2),
      state: 'late',
      predictedAt: now.add({ minutes: 20 }),
    });
    const risk = record({ deliveryId: delivery(3), state: 'at-risk' });
    const cold = record({ deliveryId: delivery(4), state: 'at-risk', temperature: 'chilled' });
    expect([risk, late, cold, later].sort(compareUrgency).map((r) => r.deliveryId)).toEqual([
      delivery(4),
      delivery(2),
      delivery(1),
      delivery(3),
    ]);
  });
});
