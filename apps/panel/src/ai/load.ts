import 'server-only';
import { serverGet } from '../server/server-fetch.ts';

/**
 * Whether an AI suggestion may be offered on this page now (handoff 84): the API answers false
 * while the capability is off, has no usable model or its cap is full, and any failure is false
 * too, so the page then works exactly as without AI. A short timeout keeps the page fast.
 */
export async function aiAvailable(path: string): Promise<boolean> {
  const read = await serverGet<{ readonly available?: unknown }>(path, { timeoutMs: 1500 });
  return read.kind === 'ok' && read.body.available === true;
}
