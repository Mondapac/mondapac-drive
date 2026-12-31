import 'server-only';
import { aiAvailable } from '../../ai/load.ts';
import { serverGet } from '../../server/server-fetch.ts';
import type { EtaWatch } from './model.ts';

/** The delay watch for the board, and whether its AI explanation may be offered now. */
export async function readDelays(): Promise<{
  readonly watch: EtaWatch | null;
  readonly aiExplain: boolean;
}> {
  const read = await serverGet<EtaWatch>('dispatch/admin/eta-watch');
  if (read.kind !== 'ok') return { watch: null, aiExplain: false };
  const aiExplain =
    read.body.settings.aiExplanation &&
    (await aiAvailable('delivery/admin/ai/delay-explanation/status'));
  return { watch: read.body, aiExplain };
}
