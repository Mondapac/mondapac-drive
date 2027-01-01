import { Banner, Card, LoadError } from '@mondapac-drive/ui';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { DeliveryMap } from '../../../../../src/live-map/delivery-map.tsx';
import { DetailView } from '../../../../../src/merchant-portal/detail-view.tsx';
import { PortalPage } from '../../../../../src/merchant-portal/page.tsx';
import { UUID } from '../../../../../src/merchant-portal/query.ts';
import type { Delivery, Proof } from '../../../../../src/merchant-portal/types.ts';
import { panelHostFor } from '../../../../../src/server/bff.ts';
import { panelConfig } from '../../../../../src/server/config.ts';
import { mapConfig } from '../../../../../src/server/map-config.ts';
import { baseMapFor } from '../../../../../src/server/map-data.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations('merchantPortal.delivery');
  return { title: t('title') };
}

/** The panel's base map with the two stops; null without a map or points. */
async function mapOf(delivery: Delivery, label: string) {
  const host = panelHostFor(panelConfig(), (await headers()).get('host'));
  const baseMap = baseMapFor(mapConfig(), host?.marketId);
  const pickup = delivery.pickup.point;
  const dropoff = delivery.dropoff.point;
  if (baseMap === null || pickup === undefined || dropoff === undefined) return null;
  return (
    <Card title={label}>
      <DeliveryMap
        baseMap={baseMap}
        label={label}
        trail={[]}
        delivery={{
          id: delivery.id,
          reference: delivery.externalReference,
          status: delivery.status,
          temperature: delivery.parcel.temperature,
          courierId: null,
          pickup,
          dropoff,
          exception: null,
        }}
      />
    </Card>
  );
}

export default async function MerchantDeliveryPage({
  params,
  searchParams,
}: {
  params: Promise<{ deliveryId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations();
  const { deliveryId } = await params;
  if (!UUID.test(deliveryId)) notFound();
  const { booked } = await searchParams;
  return (
    <PortalPage
      screen="deliveries"
      title={t('merchantPortal.delivery.title')}
      render={async ({ session, role }) => {
        const read = await serverGet<Delivery>(`merchant-portal/deliveries/${deliveryId}`);
        if (read.kind === 'not-found') {
          return <Banner tone="attention">{t('merchantPortal.error.delivery.not-found')}</Banner>;
        }
        if (read.kind !== 'ok') {
          return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
        }
        const delivery = read.body;
        const proof =
          delivery.status === 'DELIVERED'
            ? await serverGet<Proof>(`merchant-portal/deliveries/${deliveryId}/proof`)
            : null;
        return (
          <>
            <h2 className="mb-3 break-all text-lg font-semibold">
              {delivery.externalReference}
              {delivery.number === null ? null : (
                <span className="text-fg-muted"> #{delivery.number}</span>
              )}
            </h2>
            {booked === '1' ? (
              <div className="mb-4" role="status">
                <Banner tone="info">{t('merchantPortal.delivery.booked')}</Banner>
              </div>
            ) : null}
            <DetailView
              delivery={delivery}
              proof={proof?.kind === 'ok' ? proof.body : null}
              role={role}
              csrfToken={session.csrfToken}
              map={await mapOf(delivery, t('merchantPortal.delivery.map'))}
            />
          </>
        );
      }}
    />
  );
}
