import { Card } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { serverGet } from '../../server/server-fetch.ts';
import { CustodyView, type CustodyNames } from './custody-view.tsx';
import type { CustodyBody } from './types.ts';

/**
 * The delivery page's chain of custody (package 93), read on its own so a failed read leaves
 * the rest of the page as it is. The page already requires `delivery.delivery.view`.
 */
export async function CustodySection({
  deliveryId,
  names,
  zone,
  canOverride,
  csrfToken,
}: {
  readonly deliveryId: string;
  readonly names: CustodyNames;
  readonly zone: string;
  readonly canOverride: boolean;
  readonly csrfToken: string;
}) {
  const t = await getTranslations('custody');
  const read = await serverGet<CustodyBody>(`delivery/admin/deliveries/${deliveryId}/custody`);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return (
      <Card title={t('title')}>
        <p className="text-sm text-fg-muted">{t('unavailable')}</p>
      </Card>
    );
  }
  return (
    <CustodyView
      deliveryId={deliveryId}
      custody={read.body}
      names={names}
      zone={zone}
      canOverride={canOverride}
      csrfToken={csrfToken}
    />
  );
}
