import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DeliverySummary } from '../ops/types.ts';
import {
  bestSuggestion,
  boardRows,
  confirmableSuggestion,
  costLines,
  courierStates,
  dueAtOf,
  exceptionOf,
  minutesLeft,
  modeOf,
  newExceptions,
  pauseAreas,
  queueCounts,
  queueOf,
  queueRows,
  resumeAtOf,
  shadowSuggestion,
  showsModeChip,
  stepSelection,
  type BoardAnswer,
  type BoardJob,
  type BoardRow,
} from './model.ts';

// The on-demand due time comes from each Market's own file: the real AU and the synthetic ZZ.
const targetOf = (file: string) =>
  (
    JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as {
      dispatch: { onDemandTargetMinutes: number };
    }
  ).dispatch.onDemandTargetMinutes;
const MARKETS = [
  ['AU', targetOf('../../../../config/markets/AU.json')],
  ['ZZ', targetOf('../../../../test/fixtures/markets/ZZ.json')],
] as const;

const BOOKED = '2026-12-12T08:00:00.000Z';
const at = (minutes: number) => Date.parse(BOOKED) + minutes * 60_000;
const id = (n: number) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const COURIER = '0190a000-0000-7000-8000-0000000000c1';

function summary(n: number, over: Partial<DeliverySummary> = {}): DeliverySummary {
  return {
    id: id(n),
    merchantId: '0190a000-0000-7000-8000-0000000000e1',
    externalReference: `ORD-${n}`,
    serviceAreaCode: 'area-1',
    mode: 'on_demand',
    status: 'DISPATCHING',
    vehicle: 'car',
    temperature: 'chilled',
    pickupPostcode: '4000',
    dropoffPostcode: '4101',
    total: { amount: '1200', currency: 'AUD' },
    createdAt: BOOKED,
    ...over,
  };
}

function job(n: number, over: Partial<BoardJob> = {}): BoardJob {
  return {
    deliveryId: id(n),
    status: 'OFFERING',
    round: 1,
    opensAt: BOOKED,
    temperature: 'chilled',
    pickup: { lat: -27.47, lng: 153.02 },
    pendingOffers: [],
    assignment: null,
    ...over,
  };
}

describe.each(MARKETS)('dispatch board model in %s', (_code, target) => {
  const answer = (jobs: BoardJob[]): BoardAnswer => ({
    settings: { offerTimeoutSeconds: 30, maxRounds: 3, onDemandTargetMinutes: target },
    jobs,
    truncated: false,
  });
  const rowsOf = (summaries: DeliverySummary[], jobs: BoardJob[] = []) =>
    boardRows(summaries, answer(jobs), new Map([[id(1), { lat: -27.5, lng: 153.05 }]]));

  it("is due the Market's target after booking on demand, and at the window's end when scheduled", () => {
    expect(dueAtOf(summary(1), target)).toBe(new Date(at(target)).toISOString());
    const window = { start: '2026-12-12T10:00:00.000Z', end: '2026-12-12T11:00:00.000Z' };
    expect(dueAtOf(summary(1, { mode: 'scheduled', window }), target)).toBe(window.end);
  });

  it('joins deliveries with their jobs, points and courier', () => {
    const [row] = rowsOf(
      [summary(1)],
      [
        job(1, {
          assignment: { courierId: COURIER, vehicle: 'car', method: 'manual', at: BOOKED },
        }),
      ],
    );
    expect(row).toMatchObject({
      reference: 'ORD-1',
      courierId: COURIER,
      pickup: { lat: -27.47, lng: 153.02 },
      dropoff: { lat: -27.5, lng: 153.05 },
    });
    expect(row?.job?.deliveryId).toBe(id(1));
  });

  it('puts each delivery in one queue by its status, job and offers', () => {
    const offerOut = [{ courierId: COURIER, expiresAt: new Date(at(1)).toISOString() }];
    const rows = rowsOf(
      [
        summary(1),
        summary(2),
        summary(3, { status: 'ASSIGNED', courierId: COURIER }),
        summary(4, { status: 'AT_DROPOFF', courierId: COURIER }),
        summary(5, { exception: 'cold-chain-breach', status: 'PICKED_UP' }),
        summary(6),
        summary(7, { status: 'DELIVERY_FAILED' }),
        summary(8, {
          mode: 'scheduled',
          status: 'SCHEDULED',
          window: { start: BOOKED, end: BOOKED },
        }),
      ],
      [job(1, { pendingOffers: offerOut }), job(2), job(6, { status: 'EXHAUSTED', round: 3 })],
    );
    const now = at(0);
    const queue = (n: number) => queueOf(rows.find((row) => row.id === id(n)) as BoardRow, now);
    expect([1, 2, 3, 4, 5, 6, 7].map(queue)).toEqual([
      'offering',
      'unassigned',
      'assigned',
      'picked-up',
      'exceptions',
      'exceptions',
      'exceptions',
    ]);
    // An offer that lapsed is no longer Offering; a scheduled window that ended is late.
    expect(queueOf(rows[0] as BoardRow, at(2))).toBe('unassigned');
    expect(exceptionOf(rows[7] as BoardRow, at(1))).toBe('late');
    expect(queueCounts(rows, now)).toEqual({
      unassigned: 2,
      offering: 1,
      assigned: 1,
      'picked-up': 1,
      exceptions: 3,
    });
  });

  it('colours couriers: busy with a delivery, holding an offer, else idle', () => {
    const other = '0190a000-0000-7000-8000-0000000000c2';
    const third = '0190a000-0000-7000-8000-0000000000c3';
    const rows = rowsOf(
      [summary(1, { status: 'ASSIGNED', courierId: COURIER }), summary(2), summary(3)],
      [
        job(2, {
          pendingOffers: [
            { courierId: other, expiresAt: new Date(at(1)).toISOString() },
            { courierId: COURIER, expiresAt: new Date(at(1)).toISOString() },
          ],
        }),
        job(3, {
          pendingOffers: [{ courierId: third, expiresAt: new Date(at(-1)).toISOString() }],
        }),
      ],
    );
    const states = courierStates(rows, at(0));
    expect(states.get(COURIER)).toBe('busy');
    expect(states.get(other)).toBe('offered');
    expect(states.has(third)).toBe(false);
  });

  it('moves a delivery to Exceptions as late once it is past due, but not while returning', () => {
    const [onTime, returning] = rowsOf([summary(1), summary(2, { status: 'RETURNING' })]) as [
      BoardRow,
      BoardRow,
    ];
    expect(queueOf(onTime, at(target - 1))).toBe('unassigned');
    expect(minutesLeft(onTime, at(target - 1))).toBe(1);
    expect(queueOf(onTime, at(target + 1))).toBe('exceptions');
    expect(minutesLeft(onTime, at(target + 1))).toBe(-1);
    expect(queueOf(returning, at(target + 30))).toBe('picked-up');
  });

  it('sorts a queue by urgency, then reference, and finds new exceptions', () => {
    const rows = rowsOf([
      summary(1, { createdAt: new Date(at(10)).toISOString() }),
      summary(2),
      summary(3, { createdAt: new Date(at(-5)).toISOString() }),
    ]);
    expect(queueRows(rows, 'unassigned', at(0)).map((row) => row.reference)).toEqual([
      'ORD-3',
      'ORD-2',
      'ORD-1',
    ]);
    const late = at(target + 1);
    expect(newExceptions(rows, new Set([id(3)]), late).map((row) => row.id)).toEqual([id(2)]);
  });
});

describe('board helpers', () => {
  it('steps the selection within the list', () => {
    const ids = ['a', 'b', 'c'];
    expect(stepSelection(ids, null, 1)).toBe('a');
    expect(stepSelection(ids, 'a', 1)).toBe('b');
    expect(stepSelection(ids, 'c', 1)).toBe('c');
    expect(stepSelection(ids, 'a', -1)).toBe('a');
    expect(stepSelection(ids, 'gone', -1)).toBe('a');
    expect(stepSelection([], 'a', 1)).toBeNull();
  });

  it('picks the nearest courier who did not decline', () => {
    const base = {
      vehicle: 'car' as const,
      coldBox: true,
      idleSince: BOOKED,
      offeredNow: false,
    };
    expect(
      bestSuggestion([
        { ...base, courierId: 'a', distanceMetres: 100, declined: true },
        { ...base, courierId: 'b', distanceMetres: 200, declined: false },
      ])?.courierId,
    ).toBe('b');
    expect(bestSuggestion([])).toBeNull();
  });
});

describe('smart dispatch on the board (package 80)', () => {
  const cost = {
    etaMinutes: 6.5,
    etaKind: 'osrm' as const,
    contractorPenalty: 8,
    idleBonus: 2,
    fairnessBonus: 1,
    reliability: 0.5,
    total: 12,
  };
  const withJob = (over: Record<string, unknown>, courierId: string | null = null) =>
    ({
      courierId,
      job: {
        deliveryId: 'd',
        status: 'WAITING',
        round: 0,
        opensAt: 'x',
        temperature: 'ambient',
        pickup: { lat: 0, lng: 0 },
        pendingOffers: [],
        assignment: null,
        ...over,
      },
    }) as never;

  it('names a job mode and shows its chip unless it plainly follows an automatic Market', () => {
    expect(modeOf(withJob({ mode: 'manual', modeCause: 'pause' }))).toEqual({
      mode: 'manual',
      cause: 'pause',
    });
    expect(modeOf(withJob({}))).toBeNull();
    expect(showsModeChip(withJob({ mode: 'automatic', modeCause: 'market' }))).toBe(false);
    expect(showsModeChip(withJob({ mode: 'automatic', modeCause: 'window' }))).toBe(true);
    expect(showsModeChip(withJob({}))).toBe(false);
  });

  it('confirms only an assisted suggestion of a delivery nobody holds, and keeps shadow apart', () => {
    const pick = (kind: 'assisted' | 'shadow') => ({ kind, courierId: 'c', cost });
    expect(confirmableSuggestion(withJob({ suggestion: pick('assisted') }))).not.toBeNull();
    expect(confirmableSuggestion(withJob({ suggestion: pick('assisted') }, 'c2'))).toBeNull();
    expect(confirmableSuggestion(withJob({ suggestion: pick('shadow') }))).toBeNull();
    expect(confirmableSuggestion(withJob({ suggestion: null }))).toBeNull();
    expect(shadowSuggestion(withJob({ suggestion: pick('shadow') }))).not.toBeNull();
    expect(shadowSuggestion(withJob({ suggestion: pick('assisted') }))).toBeNull();
  });

  it('lists the cost terms in minutes with the bonuses taken off', () => {
    const lines = costLines(cost);
    expect(lines.map((line) => line.term)).toEqual([
      'eta',
      'contractor',
      'idle',
      'fairness',
      'reliability',
      'total',
    ]);
    expect(lines.map((line) => line.minutes)).toEqual([6.5, 8, -2, -1, 0.5, 12]);
    expect(lines.reduce((sum, line) => (line.term === 'total' ? sum : sum + line.minutes), 0)).toBe(
      cost.total,
    );
  });

  it('sets an automatic resume as an instant, or none', () => {
    expect(resumeAtOf(Date.parse('2026-12-16T00:00:00Z'), 90)).toBe('2026-12-16T01:30:00.000Z');
    expect(resumeAtOf(0, null)).toBeNull();
  });

  it('offers the Market areas, then any area the board or a pause names, once and sorted', () => {
    expect(
      pauseAreas(
        ['south'],
        [{ serviceAreaCode: 'north' }, { serviceAreaCode: 'south' }],
        [{ serviceAreaCode: null }, { serviceAreaCode: 'east' }],
      ),
    ).toEqual(['east', 'north', 'south']);
  });
});
