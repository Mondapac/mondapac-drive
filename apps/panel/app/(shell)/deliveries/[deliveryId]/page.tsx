import { Badge, BackLink, Card, LoadError } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { adminNames } from '../../../../src/agents/reads.ts';
import { TranscriptCard } from '../../../../src/communications/transcript-card.tsx';
import { COMMS_PERMISSION, type DeliveryTranscript } from '../../../../src/communications/types.ts';
import { ColdChainChart } from '../../../../src/deliveries/cold-chain-chart.tsx';
import { CustodySection } from '../../../../src/deliveries/custody/custody-section.tsx';
import { DeliveryActions } from '../../../../src/deliveries/delivery-actions.tsx';
import { AiSuggestion } from '../../../../src/ai/ai-suggestion.tsx';
import { aiAvailable } from '../../../../src/ai/load.ts';
import { DeliveryDetail } from '../../../../src/deliveries/delivery-detail.tsx';
import {
  CopyTrackingLink,
  ProofPhotoButton,
  ResendRecipientSms,
} from '../../../../src/deliveries/detail-commands.tsx';
import { DeliveryStatusBadge } from '../../../../src/deliveries/status-badge.tsx';
import { Timeline } from '../../../../src/deliveries/timeline.tsx';
import {
  deliveryLabel,
  OPERATIONS_PERMISSION,
  type DeliveryDetailBody,
} from '../../../../src/deliveries/types.ts';
import { deliveryZone } from '../../../../src/deliveries/zone.ts';
import { formatInstant } from '../../../../src/shared/format.ts';
import { DISPATCH_PERMISSION, type DispatchJob } from '../../../../src/deliveries/dispatch-job.ts';
import { DispatchJobCard } from '../../../../src/deliveries/dispatch-job-card.tsx';
import { DispatchPanel } from '../../../../src/deliveries/dispatch-panel.tsx';
import { namesFor } from '../../../../src/deliveries/names.ts';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../../src/ops/notice.tsx';
import { PERMISSION, UUID } from '../../../../src/ops/types.ts';
import { AddressCheckCard } from '../../../../src/places/address-check-card.tsx';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('deliveries.title') };
}

export default async function DeliveryPage({
  params,
}: {
  readonly params: Promise<{ readonly deliveryId: string }>;
}) {
  const { deliveryId } = await params;
  if (!UUID.test(deliveryId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  if (!keys.has(PERMISSION.deliveryView)) {
    return (
      <AdminShell session={session} activeId="deliveries" title={t('deliveries.title')}>
        <NoAccess scope="deliveries" />
      </AdminShell>
    );
  }
  const [result, names, jobRead, admins, aiExplain, transcriptRead] = await Promise.all([
    serverGet<DeliveryDetailBody>(`delivery/admin/deliveries/${deliveryId}`),
    namesFor(keys),
    keys.has(DISPATCH_PERMISSION.jobView)
      ? serverGet<DispatchJob>(`dispatch/admin/deliveries/${deliveryId}`)
      : Promise.resolve(null),
    adminNames(keys),
    // Handoff 84: "why is this delivery late" shows only while the API offers it.
    aiAvailable('delivery/admin/ai/delay-explanation/status'),
    // Handoff 90: personal data, so only with its own key; the API audits the read.
    keys.has(COMMS_PERMISSION.transcriptView)
      ? serverGet<DeliveryTranscript>(`communications/admin/deliveries/${deliveryId}/transcript`)
      : Promise.resolve(null),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') {
    return (
      <AdminShell session={session} activeId="deliveries" title={t('deliveries.title')}>
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </AdminShell>
    );
  }
  const delivery = result.body;
  const locale = await getLocale();
  const zone = await deliveryZone();
  // A delivery booked a moment ago may have no job yet (404); the card is then left out.
  const job = jobRead?.kind === 'ok' ? jobRead.body : null;
  const canAssignJob = job !== null && keys.has(DISPATCH_PERMISSION.jobAssign);
  const label = deliveryLabel(delivery);
  const title = t('deliveries.detail.title', { reference: label });
  const proof = delivery.history.find((entry) => entry.type === 'delivered')?.proof;
  const coldChain = delivery.parcel.temperature !== 'ambient';
  return (
    <AdminShell session={session} activeId="deliveries" title={title}>
      <BackLink href="/deliveries" label={t('deliveries.back')} />
      <NoticeProvider>
        <div className="mb-4 mt-2 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex flex-col gap-1">
            <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
              <span className="break-all">{title}</span>
              <DeliveryStatusBadge
                status={delivery.status}
                label={t(`deliveries.status.${delivery.status}`)}
              />
              {coldChain ? (
                <Badge tone="info">
                  {t(`deliveries.temperature.${delivery.parcel.temperature}`)}
                </Badge>
              ) : null}
            </h1>
            <p className="text-fg-muted">
              {t('deliveries.detail.lede', {
                reference: delivery.externalReference,
                booked: formatInstant(delivery.createdAt, locale, zone),
              })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {keys.has(OPERATIONS_PERMISSION.linkIssue) ? (
              <CopyTrackingLink deliveryId={delivery.id} csrfToken={session.csrfToken} />
            ) : null}
            <DeliveryActions
              deliveryId={delivery.id}
              label={label}
              status={delivery.status}
              version={delivery.version}
              dropoff={delivery.dropoff}
              coldChain={coldChain}
              canManage={keys.has(OPERATIONS_PERMISSION.manage)}
              canCredit={keys.has(OPERATIONS_PERMISSION.creditRequest)}
              csrfToken={session.csrfToken}
            />
          </div>
        </div>
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <div className="flex flex-col gap-4">
            {delivery.coldChainLimitCelsius === null ? null : (
              <Card title={t('deliveries.cold.title')}>
                <ColdChainChart
                  history={delivery.history}
                  limit={delivery.coldChainLimitCelsius}
                  zone={zone}
                />
              </Card>
            )}
            {proof === undefined && delivery.proofPhotos.length === 0 ? null : (
              <Card title={t('deliveries.proof.title')}>
                <div className="flex flex-col gap-3">
                  {proof?.kind === 'pin' ? (
                    <p className="font-medium">{t('deliveries.detail.proof-pin')}</p>
                  ) : null}
                  {delivery.proofPhotos.length === 0 ? null : keys.has(
                      OPERATIONS_PERMISSION.proofView,
                    ) ? (
                    <>
                      <div className="flex flex-wrap gap-2">
                        {delivery.proofPhotos.map((photo, index) => (
                          <ProofPhotoButton
                            key={photo.id}
                            deliveryId={delivery.id}
                            photoId={photo.id}
                            label={t('deliveries.proof.view', { n: index + 1 })}
                          />
                        ))}
                      </div>
                      <p className="text-sm text-fg-muted">{t('deliveries.proof.logged')}</p>
                    </>
                  ) : (
                    <p className="text-sm text-fg-muted">
                      {t('deliveries.proof.photos', { count: delivery.proofPhotos.length })}
                    </p>
                  )}
                </div>
              </Card>
            )}
            <DeliveryDetail
              delivery={delivery}
              merchantName={names.merchants.get(delivery.merchantId)}
              couriers={names.couriers}
              zone={zone}
            />
            <CustodySection
              deliveryId={delivery.id}
              names={{ courier: names.couriers, admin: admins, merchant: names.merchants }}
              zone={zone}
              canOverride={keys.has(OPERATIONS_PERMISSION.manage)}
              csrfToken={session.csrfToken}
            />
            {transcriptRead === null ? null : (
              <TranscriptCard
                deliveryId={delivery.id}
                transcript={transcriptRead.kind === 'ok' ? transcriptRead.body : null}
                zone={zone}
                canWrite={keys.has(COMMS_PERMISSION.dispatchChat)}
                canSeeRelays={keys.has(COMMS_PERMISSION.relayManage)}
                csrfToken={session.csrfToken}
              />
            )}
          </div>
          <div className="flex flex-col gap-4">
            {job !== null ? (
              <DispatchJobCard
                job={job}
                couriers={names.couriers}
                activeCouriers={names.activeCouriers}
                quotedVehicle={delivery.quote.vehicle}
                canAssign={canAssignJob}
                csrfToken={session.csrfToken}
              />
            ) : jobRead?.kind === 'unavailable' ? (
              <Card title={t('deliveries.job.title')}>
                <p className="text-sm text-fg-muted">{t('deliveries.job.unavailable')}</p>
              </Card>
            ) : null}
            <DispatchPanel
              deliveryId={delivery.id}
              status={delivery.status}
              couriers={names.activeCouriers}
              quotedVehicle={delivery.quote.vehicle}
              canDispatch={keys.has(PERMISSION.deliveryDispatch)}
              assignsOnJob={canAssignJob}
              canCancel={keys.has(PERMISSION.deliveryCancel)}
              csrfToken={session.csrfToken}
            />
            <AddressCheckCard deliveryId={delivery.id} keys={keys} zone={zone} />
            {aiExplain ? (
              <AiSuggestion
                kind="delay-explanation"
                path={`delivery/admin/deliveries/${delivery.id}/ai/delay-explanation`}
                body={{}}
                csrfToken={session.csrfToken}
              />
            ) : null}
            {keys.has(OPERATIONS_PERMISSION.smsResend) ? (
              <Card title={t('deliveries.sms.title')}>
                <div className="flex flex-col items-start gap-3">
                  <p className="text-sm text-fg-muted">{t('deliveries.sms.body')}</p>
                  <ResendRecipientSms deliveryId={delivery.id} csrfToken={session.csrfToken} />
                </div>
              </Card>
            ) : null}
            <Card title={t('deliveries.timeline.title')}>
              <Timeline
                deliveryId={delivery.id}
                entries={delivery.activity}
                admins={admins}
                canNote={keys.has(OPERATIONS_PERMISSION.manage)}
                csrfToken={session.csrfToken}
                zone={zone}
              />
            </Card>
          </div>
        </div>
      </NoticeProvider>
    </AdminShell>
  );
}
