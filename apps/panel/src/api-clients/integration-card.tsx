import { Badge, Card, DataList } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import type { ApiSettings } from './settings.ts';

/** Where a client's developer starts: the base path, the docs and the store plugins offered. */
export async function IntegrationCard({ settings }: { readonly settings: ApiSettings }) {
  const t = await getTranslations('api-clients.integration');
  const code = (text: string) => (
    <code dir="ltr" className="break-all">
      {text}
    </code>
  );
  const state = (on: boolean | null) =>
    on === null ? (
      t('unknown')
    ) : (
      <Badge tone={on ? 'success' : 'neutral'}>{t(on ? 'on' : 'off')}</Badge>
    );
  return (
    <Card title={t('title')}>
      <DataList
        missing={t('unknown')}
        rows={[
          { label: t('base-url'), value: code('/v1') },
          { label: t('docs'), value: code('docs/api/README.md') },
          { label: 'Shopify', value: state(settings.shopify) },
          { label: 'WooCommerce', value: state(settings.woocommerce) },
        ]}
      />
    </Card>
  );
}
