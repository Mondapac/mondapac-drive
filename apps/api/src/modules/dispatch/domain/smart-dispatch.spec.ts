import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AU, ZZ, courierId, dispatchSettings } from '../../../../test/support/dispatch-markets';
import { DECLINE_REASONS as CONFIG_DECLINE_REASONS } from '../../../platform/market-config/market-config';
import {
  boostAmount,
  DECLINE_REASONS,
  effectiveMode,
  escalationFor,
  nearestForEta,
  pauseHolds,
  payBoostFor,
  scoreCandidates,
  withinColdLimit,
  type CandidateFacts,
  type DispatchPause,
  type EtaKind,
  type SmartSettings,
} from './smart-dispatch';

const now = Temporal.Instant.from('2026-12-16T00:30:00Z'); // 10:30 Wednesday in Brisbane

const pause = (overrides: Partial<DispatchPause> = {}): DispatchPause => ({
  id: '0190d000-0000-7000-8000-000000000001' as Id<'DispatchPause'>,
  serviceAreaCode: null,
  reason: 'storm',
  pausedBy: 'admin-1',
  pausedAt: now.subtract({ minutes: 5 }),
  resumeAt: null,
  endedAt: null,
  ...overrides,
});

it('keeps the decline reasons of the domain and the Market schema equal', () => {
  expect([...DECLINE_REASONS]).toEqual([...CONFIG_DECLINE_REASONS]);
});

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('smart dispatch rules in %s (handoff 80)', (_code, marketId) => {
  const settings = dispatchSettings.get(marketId);
  const smart: SmartSettings = settings.smart;
  const base = (over: Partial<Parameters<typeof effectiveMode>[0]> = {}) =>
    effectiveMode({
      marketMode: 'automatic',
      smart: { areaModes: {}, windows: [] },
      serviceAreaCode: 'area-1',
      now,
      timeZone: settings.timeZone,
      pauses: [],
      ...over,
    });

  describe('effectiveMode', () => {
    it("is the Market's mode without overrides", () => {
      expect(base()).toEqual({ mode: 'automatic', cause: 'market' });
      expect(base({ marketMode: 'assisted' })).toEqual({ mode: 'assisted', cause: 'market' });
    });

    it("takes the area's mode over the Market's", () => {
      expect(base({ smart: { areaModes: { 'area-1': 'manual' }, windows: [] } })).toEqual({
        mode: 'manual',
        cause: 'area',
      });
      expect(base({ smart: { areaModes: { 'area-2': 'manual' }, windows: [] } })).toEqual({
        mode: 'automatic',
        cause: 'market',
      });
    });

    it('takes a matching time window over the area, the area-specific window first', () => {
      const local = now.toZonedDateTimeISO(settings.timeZone);
      const day = local.dayOfWeek;
      const hh = String(local.hour).padStart(2, '0');
      const next = String(local.hour + 1).padStart(2, '0');
      const windows = [
        { days: [day], start: `${hh}:00`, end: `${next}:00`, mode: 'assisted' as const },
        {
          days: [day],
          start: `${hh}:00`,
          end: `${next}:00`,
          mode: 'manual' as const,
          areas: ['area-1'],
        },
      ];
      expect(base({ smart: { areaModes: { 'area-1': 'automatic' }, windows } })).toEqual({
        mode: 'manual',
        cause: 'window',
      });
      expect(base({ serviceAreaCode: 'area-9', smart: { areaModes: {}, windows } })).toEqual({
        mode: 'assisted',
        cause: 'window',
      });
      const otherDay = (day % 7) + 1;
      expect(
        base({ smart: { areaModes: {}, windows: [{ ...windows[0]!, days: [otherDay] }] } }),
      ).toEqual({ mode: 'automatic', cause: 'market' });
    });

    it('lets a window end at its end minute (end is exclusive)', () => {
      const local = now.toZonedDateTimeISO(settings.timeZone);
      const hhmm = `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`;
      const windows = [
        { days: [local.dayOfWeek], start: '00:00', end: hhmm, mode: 'manual' as const },
      ];
      expect(base({ smart: { areaModes: {}, windows } }).cause).toBe('market');
    });

    it('holds every job of a paused Market or area for a dispatcher', () => {
      expect(base({ pauses: [pause()] })).toEqual({ mode: 'manual', cause: 'pause' });
      expect(base({ pauses: [pause({ serviceAreaCode: 'area-1' })] }).cause).toBe('pause');
      expect(base({ pauses: [pause({ serviceAreaCode: 'area-2' })] }).cause).toBe('market');
    });

    it('ignores a pause that ended or whose resume time passed', () => {
      expect(base({ pauses: [pause({ endedAt: now })] }).cause).toBe('market');
      expect(base({ pauses: [pause({ resumeAt: now })] }).cause).toBe('market');
      expect(pauseHolds(pause({ resumeAt: now.add({ seconds: 1 }) }), now)).toBe(true);
    });

    it('keeps a "manual only" delivery manual, below a pause', () => {
      expect(base({ manualOnly: true, marketMode: 'assisted' })).toEqual({
        mode: 'manual',
        cause: 'delivery',
      });
      expect(base({ manualOnly: true, pauses: [pause()] }).cause).toBe('pause');
    });
  });

  describe('escalation and pay boost', () => {
    const on = {
      escalation: {
        radius: { enabled: true, fromRound: 3, factor: 1.5 },
        wave: { enabled: true, fromRound: 4, size: 3 },
      },
    };

    it('widens the radius, then the wave, from their rounds', () => {
      const b = { searchRadiusMetres: settings.searchRadiusMetres, waveSize: 1 };
      expect(escalationFor(2, b, on)).toEqual({ ...b, step: 0 });
      expect(escalationFor(3, b, on)).toEqual({
        searchRadiusMetres: Math.round(settings.searchRadiusMetres * 1.5),
        waveSize: 1,
        step: 1,
      });
      expect(escalationFor(4, b, on)).toEqual({
        searchRadiusMetres: Math.round(settings.searchRadiusMetres * 1.5),
        waveSize: 3,
        step: 2,
      });
    });

    it('never shrinks a wave and changes nothing when a step is off', () => {
      const b = { searchRadiusMetres: 1000, waveSize: 5 };
      expect(escalationFor(9, b, on).waveSize).toBe(5);
      const off = {
        escalation: {
          radius: { ...on.escalation.radius, enabled: false },
          wave: { ...on.escalation.wave, enabled: false },
        },
      };
      expect(escalationFor(9, b, off)).toEqual({ ...b, step: 0 });
    });

    it("follows the Market's file: AU off, ZZ on", () => {
      const b = { searchRadiusMetres: settings.searchRadiusMetres, waveSize: settings.waveSize };
      expect(escalationFor(10, b, smart).step).toBe(marketId === AU ? 0 : 2);
    });

    it('boosts pay only when on and from its round, capped, in whole minor units', () => {
      // The Market's file: AU off, ZZ on from round 2 at 20 percent, capped at 300.
      expect(payBoostFor(1, smart)).toBeNull();
      expect(payBoostFor(5, smart)).toEqual(
        marketId === AU ? null : { percent: 20, capMinor: 300 },
      );
      const boost = { payBoost: { enabled: true, fromRound: 3, percent: 10, capMinor: 500 } };
      expect(payBoostFor(2, boost)).toBeNull();
      expect(payBoostFor(3, boost)).toEqual({ percent: 10, capMinor: 500 });
      expect(boostAmount(1234, { percent: 10, capMinor: 500 })).toBe(123);
      expect(boostAmount(99_999, { percent: 10, capMinor: 500 })).toBe(500);
    });
  });

  describe('scoreCandidates', () => {
    const facts = (n: number, over: Partial<CandidateFacts> = {}): CandidateFacts => ({
      courierId: courierId(n),
      vehicle: 'car',
      employed: false,
      distanceMetres: 1000 * n,
      idleSince: now,
      acceptanceRate: null,
      onTimeRate: null,
      deliveredToday: 0,
      ...over,
    });
    const eta = (entries: [number, number][], kind: EtaKind = 'osrm') =>
      new Map(
        entries.map(([n, minutes]) => [courierId(n) as string, { seconds: minutes * 60, kind }]),
      );
    const weights = {
      employeeLeadMinutes: 8,
      idleMinutesPerHour: 2,
      idleMaxMinutes: 5,
      fairnessMinutesPerDelivery: 1,
      fairnessMaxMinutes: 4,
      reliabilityMaxMinutes: 2,
    };
    const rank = (
      candidates: CandidateFacts[],
      etas: Map<string, { seconds: number; kind: EtaKind }>,
      preferEmployed = true,
      w = weights,
    ) => scoreCandidates(candidates, etas, w, { now, preferEmployed }).map((c) => c.courierId);

    it('ranks by ETA, not by straight-line distance', () => {
      expect(
        rank(
          [facts(1), facts(2)],
          eta([
            [1, 12],
            [2, 6],
          ]),
        ),
      ).toEqual([courierId(2), courierId(1)]);
    });

    it('gives the job to an employee unless a contractor is at least N minutes closer', () => {
      const employee = facts(1, { employed: true });
      expect(
        rank(
          [employee, facts(2)],
          eta([
            [1, 10],
            [2, 3],
          ]),
        ),
      ).toEqual([courierId(1), courierId(2)]);
      expect(
        rank(
          [employee, facts(2)],
          eta([
            [1, 10],
            [2, 1.5],
          ]),
        ),
      ).toEqual([courierId(2), courierId(1)]);
      // Without "prefer employees", no lead.
      expect(
        rank(
          [employee, facts(2)],
          eta([
            [1, 10],
            [2, 3],
          ]),
          false,
        ),
      ).toEqual([courierId(2), courierId(1)]);
    });

    it('adds no contractor penalty when no employee is a candidate', () => {
      const [first] = scoreCandidates([facts(1)], eta([[1, 5]]), weights, {
        now,
        preferEmployed: true,
      });
      expect(first?.cost.contractorPenalty).toBe(0);
      expect(first?.cost.total).toBe(5);
    });

    it('favours the longer idle and the courier with fewer deliveries today, capped', () => {
      const idle = facts(1, { idleSince: now.subtract({ hours: 10 }) });
      const [scored] = scoreCandidates([idle], eta([[1, 10]]), weights, {
        now,
        preferEmployed: true,
      });
      expect(scored?.cost.idleBonus).toBe(5);
      const busy = facts(2, { deliveredToday: 12 });
      const quiet = facts(3, { deliveredToday: 0 });
      const both = scoreCandidates(
        [busy, quiet],
        eta([
          [2, 9],
          [3, 11],
        ]),
        weights,
        {
          now,
          preferEmployed: true,
        },
      );
      expect(both.map((c) => c.courierId)).toEqual([courierId(3), courierId(2)]);
      expect(both[0]?.cost.fairnessBonus).toBe(4);
    });

    it('weighs reliability lightly and counts no history as perfect', () => {
      const poor = facts(1, { acceptanceRate: 0, onTimeRate: 0 });
      const fresh = facts(2);
      const out = scoreCandidates(
        [poor, fresh],
        eta([
          [1, 5],
          [2, 6],
        ]),
        weights,
        {
          now,
          preferEmployed: true,
        },
      );
      // A gap under the light reliability cap goes to the courier with no history.
      expect(out[0]?.courierId).toBe(courierId(2));
      expect(out[1]?.cost.reliability).toBe(2);
      expect(out[0]?.cost.reliability).toBe(0);
      // A larger ETA gap is never outweighed by reliability.
      const out2 = scoreCandidates(
        [poor, fresh],
        eta([
          [1, 5],
          [2, 7.5],
        ]),
        weights,
        {
          now,
          preferEmployed: true,
        },
      );
      expect(out2[0]?.courierId).toBe(courierId(1));
    });

    it('breaks ties by distance then id, whatever the input order', () => {
      const a = facts(1, { distanceMetres: 500 });
      const b = facts(2, { distanceMetres: 400 });
      const etas = eta([
        [1, 5],
        [2, 5],
      ]);
      expect(rank([a, b], etas)).toEqual(rank([b, a], etas));
      expect(rank([a, b], etas)[0]).toBe(courierId(2));
    });

    it("uses the Market's own weights", () => {
      const employee = facts(1, { employed: true });
      const contractor = facts(2);
      const lead = smart.employeeLeadMinutes;
      const out = scoreCandidates(
        [employee, contractor],
        eta([
          [1, 10],
          [2, 10 - lead + 0.5],
        ]),
        smart,
        { now, preferEmployed: true },
      );
      expect(out[0]?.courierId).toBe(courierId(1));
    });
  });

  it('asks a road ETA of the K nearest only', () => {
    const list = [3, 1, 2].map((n) => ({ courierId: `c${n}`, distanceMetres: n * 100 }));
    expect(nearestForEta(list, 2).map((c) => c.courierId)).toEqual(['c1', 'c2']);
  });

  it("keeps chilled and frozen within the Market's limit; ambient has none", () => {
    const limit = smart.coldChain.maxMinutes.frozen * 60;
    expect(withinColdLimit('ambient', 99_999, 99_999, smart)).toBe(true);
    expect(withinColdLimit('frozen', limit / 2, limit / 2, smart)).toBe(true);
    expect(withinColdLimit('frozen', limit / 2, limit / 2 + 1, smart)).toBe(false);
    expect(
      withinColdLimit('chilled', 1e6, 1e6, {
        coldChain: { priority: true, maxMinutes: { chilled: 0, frozen: 0 } },
      }),
    ).toBe(true);
  });
});
