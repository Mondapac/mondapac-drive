import 'server-only';
import type { ApiKey, Merchant } from '../ops/types.ts';
import { serverGet } from '../server/server-fetch.ts';
import { SETTINGS_KEYS, type SectionPage } from '../settings/types.ts';
import { apiSettingsOf, type ApiSettings } from './settings.ts';

/** Merchants whose keys are read at the same time. */
const BATCH = 8;

/** The active keys of each merchant; null for a merchant whose read failed. */
export async function readKeyCounts(
  merchants: readonly Merchant[],
): Promise<ReadonlyMap<string, number | null>> {
  const counts = new Map<string, number | null>();
  for (let from = 0; from < merchants.length; from += BATCH) {
    await Promise.all(
      merchants.slice(from, from + BATCH).map(async ({ merchantId }) => {
        const answer = await serverGet<{ readonly items: readonly ApiKey[] }>(
          `identity/admin/merchants/${merchantId}/api-keys`,
        );
        counts.set(merchantId, answer.kind === 'ok' ? answer.body.items.length : null);
      }),
    );
  }
  return counts;
}

/** Settings > Merchant API, when the session may view settings. */
export async function readApiSettings(permissionKeys: readonly string[]): Promise<ApiSettings> {
  if (!permissionKeys.includes(SETTINGS_KEYS.view)) return apiSettingsOf(null);
  const answer = await serverGet<SectionPage>('settings/admin/sections/merchant-api');
  return apiSettingsOf(answer.kind === 'ok' ? answer.body : null);
}
