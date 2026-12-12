import type { ApiResult } from '../api/client.ts';

export type Outcome<T> =
  | { readonly item: T; readonly state: 'done' }
  | { readonly item: T; readonly state: 'failed'; readonly code: string; readonly status: number }
  /** Never sent: an earlier call hit the invitation or request budget (429). */
  | { readonly item: T; readonly state: 'skipped' };

/**
 * Calls the API once per item, in order, one at a time. A 429 (a budget is used up) stops the run:
 * the item that met it is `failed` and every later one `skipped`. Any other failure is recorded
 * and the run goes on, so one bad row never hides the rest.
 */
export async function runSequence<T>(
  items: readonly T[],
  call: (item: T) => Promise<ApiResult<unknown>>,
): Promise<readonly Outcome<T>[]> {
  const outcomes: Outcome<T>[] = [];
  let stopped = false;
  for (const item of items) {
    if (stopped) {
      outcomes.push({ item, state: 'skipped' });
      continue;
    }
    const result = await call(item);
    if (result.ok) {
      outcomes.push({ item, state: 'done' });
      continue;
    }
    outcomes.push({
      item,
      state: 'failed',
      code: result.failure.code,
      status: result.failure.status,
    });
    if (result.failure.status === 429 || result.failure.code === 'request.throttled')
      stopped = true;
  }
  return outcomes;
}
