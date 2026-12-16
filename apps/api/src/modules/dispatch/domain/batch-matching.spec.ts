import type { Id } from '@mondapac-drive/shared-kernel';
import { courierId } from '../../../../test/support/dispatch-markets';
import { assignMinCost, batchAssign, batchDue } from './batch-matching';

const job = (n: number) =>
  `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}` as Id<'DispatchJob'>;
const INF = Number.POSITIVE_INFINITY;

describe('assignMinCost (Hungarian method)', () => {
  it('finds the lowest total, not the greedy one', () => {
    // Greedy row by row takes 1 for row 0 (col 0), then 10 for row 1: total 11.
    // The best is row 0 -> col 1 (2), row 1 -> col 0 (3): total 5.
    expect(
      assignMinCost([
        [1, 2],
        [3, 10],
      ]),
    ).toEqual([1, 0]);
  });

  it('solves a classic 3x3', () => {
    const cost = [
      [4, 1, 3],
      [2, 0, 5],
      [3, 2, 2],
    ];
    const answer = assignMinCost(cost);
    expect(answer.reduce((sum, col, row) => sum + cost[row]![col]!, 0)).toBe(5);
    expect(new Set(answer).size).toBe(3);
  });

  it('leaves extra rows without a column and uses the cheaper rows', () => {
    expect(assignMinCost([[9], [2], [5]])).toEqual([-1, 0, -1]);
  });

  it('never assigns a forbidden pair', () => {
    expect(
      assignMinCost([
        [INF, 1],
        [INF, 2],
      ]),
    ).toEqual([1, -1]);
    expect(assignMinCost([[INF, INF]])).toEqual([-1]);
  });

  it('takes negative costs (bonuses larger than the ETA)', () => {
    expect(
      assignMinCost([
        [-3, 0],
        [-1, -5],
      ]),
    ).toEqual([0, 1]);
  });

  it('matches a few rows against many columns, and many rows against a few', () => {
    const wide = [Array.from({ length: 300 }, (_, c) => (c === 217 ? 1 : 50))];
    expect(assignMinCost(wide)).toEqual([217]);
    const tall = Array.from({ length: 300 }, (_, r) => [r === 42 ? 1 : 50]);
    const picks = assignMinCost(tall);
    expect(picks[42]).toBe(0);
    expect(picks.filter((col) => col === 0)).toHaveLength(1);
  });

  it('stays fast at the largest batch (100 jobs, 1000 couriers)', () => {
    const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const next = random(11);
    const cost = Array.from({ length: 100 }, () => Array.from({ length: 1000 }, () => next() * 30));
    const began = performance.now();
    const picks = assignMinCost(cost);
    expect(performance.now() - began).toBeLessThan(2000);
    expect(new Set(picks).size).toBe(100);
  });

  it('answers empty inputs', () => {
    expect(assignMinCost([])).toEqual([]);
    expect(assignMinCost([[], []])).toEqual([-1, -1]);
  });
});

describe('batchAssign (handoff 82)', () => {
  it('gives each job a different courier with the lowest total cost', () => {
    const picks = batchAssign(
      [
        {
          jobId: job(1),
          candidates: [
            { courierId: courierId(1), cost: 1 },
            { courierId: courierId(2), cost: 2 },
          ],
        },
        { jobId: job(2), candidates: [{ courierId: courierId(1), cost: 3 }] },
      ],
      { maxJobs: 50 },
    );
    expect(picks.get(job(1))).toBe(courierId(2));
    expect(picks.get(job(2))).toBe(courierId(1));
  });

  it('leaves a job without a pick when its couriers serve cheaper jobs', () => {
    const picks = batchAssign(
      [
        { jobId: job(1), candidates: [{ courierId: courierId(1), cost: 9 }] },
        { jobId: job(2), candidates: [{ courierId: courierId(1), cost: 2 }] },
      ],
      { maxJobs: 50 },
    );
    expect(picks.has(job(1))).toBe(false);
    expect(picks.get(job(2))).toBe(courierId(1));
  });

  it('takes at most maxJobs jobs, in order', () => {
    const jobs = [1, 2, 3].map((n) => ({
      jobId: job(n),
      candidates: [{ courierId: courierId(n), cost: 1 }],
    }));
    expect([...batchAssign(jobs, { maxJobs: 2 }).keys()]).toEqual([job(1), job(2)]);
  });

  it('does not depend on the order couriers are listed in', () => {
    const a = batchAssign(
      [
        {
          jobId: job(1),
          candidates: [
            { courierId: courierId(2), cost: 1 },
            { courierId: courierId(1), cost: 1 },
          ],
        },
      ],
      { maxJobs: 5 },
    );
    const b = batchAssign(
      [
        {
          jobId: job(1),
          candidates: [
            { courierId: courierId(1), cost: 1 },
            { courierId: courierId(2), cost: 1 },
          ],
        },
      ],
      { maxJobs: 5 },
    );
    expect(a.get(job(1))).toBe(b.get(job(1)));
  });
});

describe('batchDue', () => {
  it('is due on the first run and once the interval has passed', () => {
    expect(batchDue(undefined, 1000, 15)).toBe(true);
    expect(batchDue(1000, 15_999, 15)).toBe(false);
    expect(batchDue(1000, 16_000, 15)).toBe(true);
  });
});
