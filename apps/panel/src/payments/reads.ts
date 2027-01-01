import 'server-only';
import { serverGet } from '../server/server-fetch.ts';
import { SETTINGS_KEYS, type SectionPage } from '../settings/types.ts';
import { GATEWAYS, type Gateway } from './types.ts';

/**
 * The gateways a terms request may name: the Market's setting when the session may read it, else
 * the real ones. The account's own is always offered. The API refuses one the Market does not.
 */
export async function gatewayOptions(
  permissionKeys: readonly string[],
  current: Gateway,
): Promise<readonly Gateway[]> {
  let offered: readonly Gateway[] = ['stripe', 'square'];
  if (permissionKeys.includes(SETTINGS_KEYS.view)) {
    const answer = await serverGet<SectionPage>('settings/admin/sections/payments');
    if (answer.kind === 'ok') {
      const value = answer.body.leaves.find((leaf) => leaf.path === 'payments.gateways')?.value;
      if (Array.isArray(value)) offered = GATEWAYS.filter((code) => value.includes(code));
    }
  }
  return offered.includes(current) ? offered : [current, ...offered];
}
