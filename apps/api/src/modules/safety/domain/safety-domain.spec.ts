import { Temporal } from '@mondapac-drive/shared-kernel';
import { distanceMetres } from './geo';
import { isNight } from './night';
import {
  acknowledged,
  answeredOk,
  checkedIn,
  isLongStop,
  missedCheckIn,
  newAlert,
  newCheckIn,
  newZone,
  nextPosition,
  openUnanswered,
  resolved,
  reviewedReport,
  type SafetyReport,
} from './records';

const T0 = Temporal.Instant.from('2027-01-05T09:00:00Z');
const A = { lat: -27.4698, lng: 153.0251 };
const NEAR = { lat: -27.4699, lng: 153.0252 };
const FAR = { lat: -27.48, lng: 153.04 };

describe('safety domain (package 91)', () => {
  it('measures distance on the sphere', () => {
    expect(distanceMetres(A, A)).toBe(0);
    expect(distanceMetres(A, NEAR)).toBeLessThan(20);
    expect(distanceMetres(A, FAR)).toBeGreaterThan(1500);
  });

  it('reads night in the Market zone, across midnight', () => {
    // 09:00Z is 19:00 in Brisbane, 09:00 in UTC.
    expect(isNight(T0, 'Australia/Brisbane', '18:00', '06:00')).toBe(true);
    expect(isNight(T0, 'UTC', '18:00', '06:00')).toBe(false);
    expect(isNight(T0, 'UTC', '08:00', '10:00')).toBe(true);
    expect(isNight(T0, 'UTC', '10:00', '10:00')).toBe(false);
  });

  it('a long-stop check asks first, then opens to ops; an answer cancels it', () => {
    const alert = newAlert({
      id: 'a1',
      kind: 'long-stop',
      courierId: 'c1',
      deliveryId: null,
      now: T0,
      point: null,
      answerMinutes: 5,
    });
    expect(alert.status).toBe('checking');
    expect(openUnanswered(alert, T0.add({ minutes: 4 }))).toBeUndefined();
    expect(openUnanswered(alert, T0.add({ minutes: 5 }))?.status).toBe('open');
    expect(answeredOk(alert, T0).status).toBe('cancelled');
  });

  it('an emergency opens at once; ops acknowledge and resolve it with a note, dropping the point', () => {
    const alert = newAlert({
      id: 'a1',
      kind: 'emergency',
      courierId: 'c1',
      deliveryId: null,
      now: T0,
      point: { ...A, accuracyMetres: 5, at: T0 },
    });
    expect(alert.status).toBe('open');
    const taken = acknowledged(alert, 'admin', T0);
    expect(taken).toMatchObject({ status: 'acknowledged', acknowledgedBy: 'admin', version: 2 });
    expect(() => resolved(taken, 'admin', '  ', T0)).toThrow('note');
    const closed = resolved(taken, 'admin', 'Called, all fine', T0);
    expect(closed).toMatchObject({ status: 'resolved', lastPoint: null, version: 3 });
    expect(() => resolved(closed, 'admin', 'again', T0)).toThrow();
  });

  it('a shadow alert needs no action', () => {
    const alert = newAlert({
      id: 'a1',
      kind: 'long-stop',
      courierId: 'c1',
      deliveryId: null,
      now: T0,
      point: null,
      shadow: true,
      answerMinutes: 5,
    });
    expect(alert.status).toBe('open');
    expect(() => acknowledged(alert, 'admin', T0)).toThrow('shadow');
  });

  it('a check-in restarts on "I\'m OK" and is missed after its grace', () => {
    const checkIn = newCheckIn({
      id: 'k1',
      courierId: 'c1',
      deliveryId: null,
      reason: 'night',
      intervalMinutes: 15,
      now: T0,
    });
    expect(missedCheckIn(checkIn, 5, T0.add({ minutes: 19 }))).toBeUndefined();
    expect(missedCheckIn(checkIn, 5, T0.add({ minutes: 20 }))?.status).toBe('missed');
    const again = checkedIn(checkIn, T0.add({ minutes: 10 }));
    expect(again.dueAt.equals(T0.add({ minutes: 25 }))).toBe(true);
  });

  it('a long stop is a still courier on a job, off its stops, with a fresh position', () => {
    const settings = {
      state: 'on' as const,
      stillMinutes: 10,
      stillRadiusMetres: 60,
      stopRadiusMetres: 150,
      answerMinutes: 5,
    };
    const first = nextPosition(
      undefined,
      { courierId: 'c1', deliveryId: 'd1', point: FAR, accuracyMetres: 5, now: T0, stops: [A] },
      60,
    );
    const later = T0.add({ minutes: 11 });
    const still = nextPosition(
      first,
      { courierId: 'c1', deliveryId: 'd1', point: FAR, accuracyMetres: 5, now: later, stops: [A] },
      60,
    );
    expect(still.stillSince.equals(T0)).toBe(true);
    expect(isLongStop(still, settings, later, 120)).toBe(true);
    // At a stop is expected; a stale position says nothing; raised once per still period.
    expect(isLongStop({ ...still, anchor: NEAR }, settings, later, 120)).toBe(false);
    expect(isLongStop(still, settings, later.add({ minutes: 5 }), 120)).toBe(false);
    expect(isLongStop({ ...still, longStopAt: later }, settings, later, 120)).toBe(false);
    const moved = nextPosition(
      { ...still, longStopAt: later },
      { courierId: 'c1', deliveryId: 'd1', point: A, accuracyMetres: 5, now: later, stops: [A] },
      60,
    );
    expect(moved.longStopAt).toBeNull();
  });

  it('a zone is an area or a circle, ends in the future within the cap', () => {
    const base = {
      id: 'z1',
      reason: 'Storm',
      by: 'admin',
      now: T0,
      maxHours: 72,
      areas: ['north'],
      until: T0.add({ hours: 2 }),
    };
    expect(
      newZone({ ...base, serviceAreaCode: 'north', center: null, radiusMetres: null }),
    ).toMatchObject({ serviceAreaCode: 'north' });
    expect(
      newZone({ ...base, serviceAreaCode: null, center: A, radiusMetres: 500 }).radiusMetres,
    ).toBe(500);
    expect(() =>
      newZone({ ...base, serviceAreaCode: 'north', center: A, radiusMetres: 500 }),
    ).toThrow();
    expect(() =>
      newZone({ ...base, serviceAreaCode: 'south', center: null, radiusMetres: null }),
    ).toThrow();
    expect(() =>
      newZone({
        ...base,
        serviceAreaCode: null,
        center: A,
        radiusMetres: 500,
        until: T0.add({ hours: 73 }),
      }),
    ).toThrow('72');
  });

  it("a review keeps the courier's own avoid and may flag the place", () => {
    const report: SafetyReport = {
      id: 'r1',
      courierId: 'c1',
      deliveryId: 'd1',
      kind: 'dangerous-animal',
      stop: 'dropoff',
      note: null,
      address: '1 Test St',
      place: 'Testville 4000',
      serviceAreaCode: 'north',
      point: A,
      avoidUntil: T0.add({ hours: 24 }),
      status: 'new',
      flaggedUntil: null,
      createdAt: T0,
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      version: 1,
    };
    const dismissed = reviewedReport(report, {
      decision: 'dismissed',
      flagPlace: false,
      note: null,
      by: 'admin',
      now: T0,
      flagDays: 30,
    });
    expect(dismissed.avoidUntil).toEqual(report.avoidUntil);
    const flagged = reviewedReport(report, {
      decision: 'reviewed',
      flagPlace: true,
      note: 'Dog',
      by: 'admin',
      now: T0,
      flagDays: 30,
    });
    expect(flagged.flaggedUntil?.equals(T0.add({ hours: 720 }))).toBe(true);
    expect(() =>
      reviewedReport(flagged, {
        decision: 'reviewed',
        flagPlace: false,
        note: null,
        by: 'a',
        now: T0,
        flagDays: 1,
      }),
    ).toThrow();
  });
});

describe('closing a long-stop check (privacy)', () => {
  it('drops the shared position when the courier answers OK', () => {
    const at = Temporal.Instant.from('2026-12-31T02:00:00Z');
    const alert = newAlert({
      id: 'a-1',
      kind: 'long-stop',
      courierId: 'c-1',
      deliveryId: 'd-1',
      now: at,
      point: { lat: -27.5, lng: 153, accuracyMetres: 5, at },
      answerMinutes: 5,
    });
    expect(answeredOk(alert, at).lastPoint).toBeNull();
  });
});
