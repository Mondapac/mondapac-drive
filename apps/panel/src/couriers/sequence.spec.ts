import { describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../api/client.ts';
import { runSequence } from './sequence.ts';

const ok: ApiResult<unknown> = { ok: true, status: 200, body: {} };
const fail = (status: number, code: string): ApiResult<unknown> => ({
  ok: false,
  failure: { status, code },
});

describe('runSequence', () => {
  it('calls once per item, in order, one at a time', async () => {
    const order: string[] = [];
    let running = 0;
    const call = vi.fn(async (item: string) => {
      running += 1;
      expect(running).toBe(1);
      order.push(item);
      await Promise.resolve();
      running -= 1;
      return ok;
    });
    const result = await runSequence(['a', 'b', 'c'], call);
    expect(order).toEqual(['a', 'b', 'c']);
    expect(result.map((entry) => entry.state)).toEqual(['done', 'done', 'done']);
  });

  it('records another failure and goes on', async () => {
    const call = vi
      .fn<(item: string) => Promise<ApiResult<unknown>>>()
      .mockResolvedValueOnce(fail(409, 'account.exists'))
      .mockResolvedValueOnce(ok);
    const result = await runSequence(['a', 'b'], call);
    expect(result).toEqual([
      { item: 'a', state: 'failed', code: 'account.exists', status: 409 },
      { item: 'b', state: 'done' },
    ]);
  });

  it('stops at the first 429 and never calls for the rest', async () => {
    const call = vi
      .fn<(item: string) => Promise<ApiResult<unknown>>>()
      .mockResolvedValueOnce(ok)
      .mockResolvedValueOnce(fail(429, 'request.throttled'))
      .mockResolvedValue(ok);
    const result = await runSequence(['a', 'b', 'c', 'd'], call);
    expect(call).toHaveBeenCalledTimes(2);
    expect(result.map((entry) => entry.state)).toEqual(['done', 'failed', 'skipped', 'skipped']);
  });
});
