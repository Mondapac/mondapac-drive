import { Card } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { serverGet } from '../../server/server-fetch.ts';
import { ChecksView } from './checks-view.tsx';
import { hasChecks, type DeliveryChecksBody } from './types.ts';

/**
 * The delivery page's return, multi-seller order and ID checks (package 102), read on its own so
 * a failed read leaves the rest of the page as it is; nothing shows for a plain delivery. The
 * page already requires `delivery.delivery.view`.
 */
export async function ChecksSection({
  deliveryId,
  currency,
  zone,
  courierNames,
}: {
  readonly deliveryId: string;
  readonly currency: string;
  readonly zone: string;
  readonly courierNames: ReadonlyMap<string, string>;
}) {
  const t = await getTranslations('delivery-checks');
  const read = await serverGet<DeliveryChecksBody>(
    `delivery/admin/deliveries/${deliveryId}/checks`,
  );
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return (
      <Card title={t('title')}>
        <p className="text-sm text-fg-muted">{t('unavailable')}</p>
      </Card>
    );
  }
  if (!hasChecks(read.body)) return null;
  return (
    <ChecksView
      deliveryId={deliveryId}
      body={read.body}
      currency={currency}
      zone={zone}
      courierNames={courierNames}
    />
  );
}
