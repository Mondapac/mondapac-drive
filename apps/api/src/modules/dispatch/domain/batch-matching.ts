import type { Id } from '@mondapac-drive/shared-kernel';

// Smart dispatch, phase 2 (handoff 82): batch matching. Every interval the sweep takes the
// automatic jobs whose wave is due and gives each its courier in one assignment that keeps the
// sum of costs lowest, instead of one job after another taking the best courier left. The
// feature is a panel setting (`dispatch.smart.batch`, off | shadow | on).

/**
 * The minimum-cost assignment of rows to columns (Hungarian method, O(n³), with potentials).
 * `cost[r][c]` may be any finite number; `Infinity` (or a non-finite value) means the pair is not
 * allowed. Answers, for each row, the column it gets, or -1 when it gets none (more rows than
 * columns, or no allowed column left). Deterministic: equal costs go to the lower index.
 */
export function assignMinCost(cost: readonly (readonly number[])[]): number[] {
  const rows = cost.length;
  if (rows === 0) return [];
  const cols = Math.max(0, ...cost.map((row) => row.length));
  if (cols === 0) return cost.map(() => -1);
  // Square it: dummy rows and columns cost 0; a forbidden pair costs more than any whole
  // assignment of allowed pairs, so it is chosen only when nothing else is left.
  const finite = cost.flatMap((row) => row.filter((value) => Number.isFinite(value)));
  const spread =
    finite.length === 0 ? 1 : Math.max(...finite.map(Math.abs)) * 2 * Math.max(rows, cols) + 1;
  const forbidden = spread;
  const n = Math.max(rows, cols);
  const at = (r: number, c: number): number => {
    if (r >= rows || c >= cols) return 0;
    const value = cost[r]?.[c];
    return value === undefined || !Number.isFinite(value) ? forbidden : value;
  };
  // 1-based arrays of the classic formulation.
  const u = new Array<number>(n + 1).fill(0);
  const v = new Array<number>(n + 1).fill(0);
  const p = new Array<number>(n + 1).fill(0);
  const way = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= n; i += 1) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(n + 1).fill(Number.POSITIVE_INFINITY);
    const used = new Array<boolean>(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0] as number;
      let delta = Number.POSITIVE_INFINITY;
      let j1 = 0;
      for (let j = 1; j <= n; j += 1) {
        if (used[j]) continue;
        const reduced = at(i0 - 1, j - 1) - (u[i0] as number) - (v[j] as number);
        if (reduced < (minv[j] as number)) {
          minv[j] = reduced;
          way[j] = j0;
        }
        if ((minv[j] as number) < delta) {
          delta = minv[j] as number;
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j += 1) {
        if (used[j]) {
          u[p[j] as number] = (u[p[j] as number] as number) + delta;
          v[j] = (v[j] as number) - delta;
        } else {
          minv[j] = (minv[j] as number) - delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0] as number;
      p[j0] = p[j1] as number;
      j0 = j1;
    } while (j0 !== 0);
  }
  const answer = new Array<number>(rows).fill(-1);
  for (let j = 1; j <= n; j += 1) {
    const row = (p[j] as number) - 1;
    const col = j - 1;
    if (row < 0 || row >= rows || col >= cols) continue;
    const value = cost[row]?.[col];
    if (value !== undefined && Number.isFinite(value)) answer[row] = col;
  }
  return answer;
}

/** One job of a batch: its candidates with the cost of giving each the job (minutes). */
export interface BatchJob {
  readonly jobId: Id<'DispatchJob'>;
  readonly candidates: readonly { readonly courierId: Id<'Courier'>; readonly cost: number }[];
}

/**
 * The courier each job of a batch gets (handoff 82): the assignment with the lowest sum of
 * costs, a courier given to one job at most. A job with no candidate left gets none. Jobs are
 * taken in the order given, at most `maxJobs` (the rest keep their own ranking), and couriers
 * ordered by id, so the answer never depends on how the inputs were read.
 */
export function batchAssign(
  jobs: readonly BatchJob[],
  options: { readonly maxJobs: number },
): Map<Id<'DispatchJob'>, Id<'Courier'>> {
  const taken = jobs.slice(0, Math.max(0, options.maxJobs));
  const couriers = [
    ...new Set(taken.flatMap((job) => job.candidates.map((candidate) => candidate.courierId))),
  ].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const column = new Map(couriers.map((courierId, index) => [courierId as string, index]));
  const matrix = taken.map((job) => {
    const row = new Array<number>(couriers.length).fill(Number.POSITIVE_INFINITY);
    for (const candidate of job.candidates) {
      const index = column.get(candidate.courierId);
      if (index !== undefined && Number.isFinite(candidate.cost)) {
        row[index] = Math.min(row[index] as number, candidate.cost);
      }
    }
    return row;
  });
  const picks = assignMinCost(matrix);
  const result = new Map<Id<'DispatchJob'>, Id<'Courier'>>();
  taken.forEach((job, index) => {
    const col = picks[index] ?? -1;
    const courierId = col >= 0 ? couriers[col] : undefined;
    if (courierId !== undefined) result.set(job.jobId, courierId);
  });
  return result;
}

/** Whether a batch tick is due: none ran yet, or the interval has passed since the last. */
export function batchDue(
  lastRunEpochMs: number | undefined,
  nowEpochMs: number,
  intervalSeconds: number,
): boolean {
  return lastRunEpochMs === undefined || nowEpochMs - lastRunEpochMs >= intervalSeconds * 1000;
}
