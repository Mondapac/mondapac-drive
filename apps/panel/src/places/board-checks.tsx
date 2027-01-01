import 'server-only';
import type { ReactNode } from 'react';
import { serverGet } from '../server/server-fetch.ts';
import { LowConfidenceProvider } from './low-confidence.tsx';
import { batchesOf } from './query.ts';
import { PLACE_KEYS } from './types.ts';

/**
 * Reads which of the board's deliveries need their address checked, once per board refresh (the
 * page server runs again on each), in batches the API accepts. A failed or slow read shows no
 * badge: the board itself never depends on it.
 */
export async function readLowConfidence(ids: readonly string[]): Promise<readonly string[]> {
  const answers = await Promise.all(
    batchesOf(ids).map((batch) =>
      serverGet<{ readonly ids: readonly string[] }>(
        `places/admin/deliveries/low-confidence?ids=${batch.map(encodeURIComponent).join(',')}`,
        { timeoutMs: 1500 },
      ),
    ),
  );
  return answers.flatMap((answer) => (answer.kind === 'ok' ? answer.body.ids : []));
}

export async function BoardAddressChecks({
  rows,
  keys,
  children,
}: {
  readonly rows: readonly { readonly id: string }[];
  readonly keys: ReadonlySet<string>;
  readonly children: ReactNode;
}) {
  const ids = keys.has(PLACE_KEYS.view) ? await readLowConfidence(rows.map((row) => row.id)) : [];
  return <LowConfidenceProvider ids={ids}>{children}</LowConfidenceProvider>;
}
