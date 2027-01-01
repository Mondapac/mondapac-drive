import type { SectionPage } from '../settings/types.ts';

/** What these screens show of Settings > Merchant API; null where it could not be read. */
export interface ApiSettings {
  readonly enabled: boolean | null;
  readonly shopify: boolean | null;
  readonly woocommerce: boolean | null;
  readonly maxRequestsPerMinute: number | null;
}

export function apiSettingsOf(page: SectionPage | null): ApiSettings {
  const value = (path: string) => page?.leaves.find((leaf) => leaf.path === path)?.value;
  const flag = (path: string) => {
    const found = value(path);
    return typeof found === 'boolean' ? found : null;
  };
  const max = value('merchantApi.maxRequestsPerMinute');
  return {
    enabled: flag('merchantApi.enabled'),
    shopify: flag('merchantApi.plugins.shopify'),
    woocommerce: flag('merchantApi.plugins.woocommerce'),
    maxRequestsPerMinute: typeof max === 'number' ? max : null,
  };
}
