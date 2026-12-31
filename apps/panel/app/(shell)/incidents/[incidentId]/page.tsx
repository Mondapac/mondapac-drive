import { BackLink, Badge, Card, LinkButton, LoadError } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { namesFor } from '../../../../src/deliveries/names.ts';
import { IncidentAction } from '../../../../src/incidents/incident-action.tsx';
import { STATUS_TONE } from '../../../../src/incidents/incidents-table.tsx';
import {
  ADDABLE_EVIDENCE,
  INCIDENT_KEYS,
  type IncidentDetail,
} from '../../../../src/incidents/types.ts';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { formatMoney } from '../../../../src/ops/money.ts';
import { NoticeProvider } from '../../../../src/ops/notice.tsx';
import { UUID } from '../../../../src/ops/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { shortInstant } from '../../../../src/shared/format.ts';
import { shortId } from '../../../../src/shared/short-id.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('incidents.detail.title') };
}

const LINK = 'inline-flex min-h-12 items-center font-medium text-link underline';

/**
 * One incident (package 92): what was reported, the delivery, seller and courier, the evidence
 * (Drive's own proof photos, temperature log, GPS trail and chat are linked by reference, never
 * copied), the timeline, and the steps the session's keys allow: take it, note, add evidence,
 * resolve with or without a credit to the merchant (above the threshold a second admin decides),
 * close or reopen, and adjust the courier's pay (never automatic; Fair Work).
 */
export default async function IncidentPage({
  params,
}: {
  readonly params: Promise<{ readonly incidentId: string }>;
}) {
  const { incidentId: rawId } = await params;
  if (!UUID.test(rawId)) notFound();
  const incidentId = rawId.toLowerCase();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  const title = t('incidents.detail.title');
  if (!keys.has(INCIDENT_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="incidents" />
      </AdminShell>
    );
  }
  const [result, names] = await Promise.all([
    serverGet<IncidentDetail>(`incidents/admin/incidents/${incidentId}`),
    namesFor(keys),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'not-found') notFound();
  const back = <BackLink href="/incidents" label={t('incidents.back')} />;
  if (result.kind !== 'ok') {
    return (
      <AdminShell session={session} activeId="incidents" title={title}>
        {back}
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </AdminShell>
    );
  }
  const incident = result.body;
  const locale = await getLocale();
  const zone = await getTimeZone();
  const currency = incident.marketCurrency;
  const money = (amount: string) => formatMoney({ amount, currency }, locale);
  const when = (iso: string) => shortInstant(iso, locale, zone);
  const who = (id: string) =>
    id === session.accountId
      ? t('incidents.you')
      : (names.couriers.get(id) ?? names.merchants.get(id) ?? shortId(id));
  const manage = keys.has(INCIDENT_KEYS.manage);
  const active = incident.status === 'open' || incident.status === 'investigating';
  const investigating = incident.status === 'investigating';
  const pendingCredit = incident.credit?.status === 'pending' ? incident.credit : null;
  const common = {
    incidentId,
    version: incident.version,
    currency,
    csrfToken: session.csrfToken,
  };
  const courierId = incident.courierId;
  const heading = t(`incidents.type.${incident.type}`);

  return (
    <AdminShell session={session} activeId="incidents" title={heading}>
      <NoticeProvider>
        {back}
        <div className="mb-4 mt-2 flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="flex flex-wrap items-center gap-3 break-words text-2xl font-semibold">
              {heading}
              <Badge tone={STATUS_TONE[incident.status]}>
                {t(`incidents.status.${incident.status}`)}
              </Badge>
              {incident.overdue ? <Badge tone="critical">{t('incidents.overdue')}</Badge> : null}
            </h1>
            <p className="text-fg-muted">
              {t('incidents.detail.reported', {
                source: t(`incidents.source.${incident.source}`),
                when: when(incident.reportedAt),
              })}
              {active ? ` · ${t('incidents.detail.due', { when: when(incident.dueAt) })}` : ''}
            </p>
            <p className="text-sm text-fg-muted">
              {incident.ownerId === null
                ? t('incidents.unowned')
                : t('incidents.detail.owner', { name: who(incident.ownerId) })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {manage && active && incident.ownerId !== session.accountId ? (
              <IncidentAction
                {...common}
                action="assign"
                variant="primary"
                label={t('incidents.action.take')}
                title={t('incidents.action.take-title')}
                body={t('incidents.action.take-body')}
                done={t('incidents.action.take-done')}
              />
            ) : null}
            {manage && active ? (
              <IncidentAction
                {...common}
                action="notes"
                fields={{ note: true }}
                label={t('incidents.action.add-note')}
                title={t('incidents.action.note-title')}
                done={t('incidents.action.note-done')}
              />
            ) : null}
            {manage && active ? (
              <IncidentAction
                {...common}
                action="evidence"
                fields={{ evidence: ADDABLE_EVIDENCE }}
                label={t('incidents.action.evidence')}
                title={t('incidents.action.evidence-title')}
                done={t('incidents.action.evidence-done')}
              />
            ) : null}
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="flex flex-col gap-4 lg:col-span-2">
            <Card title={t('incidents.detail.what')}>
              <p className="whitespace-pre-wrap break-words">{incident.summary}</p>
            </Card>

            {pendingCredit !== null ? (
              <Card title={t('incidents.credit.waiting-title')}>
                <div className="flex flex-col gap-3">
                  <p>
                    {t('incidents.credit.waiting-body', {
                      amount: money(pendingCredit.amount),
                      name: who(pendingCredit.proposedBy),
                    })}
                  </p>
                  {keys.has(INCIDENT_KEYS.approve) ? (
                    <div className="flex flex-wrap gap-3">
                      <IncidentAction
                        {...common}
                        action="credit/decision"
                        extra={{ approve: true }}
                        variant="primary"
                        fields={{ note: true, noteOptional: true }}
                        disabled={pendingCredit.proposedBy === session.accountId}
                        disabledReason={t('incidents.credit.same-admin')}
                        label={t('incidents.credit.approve')}
                        title={t('incidents.credit.approve-title')}
                        body={t('incidents.credit.approve-body', {
                          amount: money(pendingCredit.amount),
                        })}
                        done={t('incidents.credit.approve-done')}
                      />
                      <IncidentAction
                        {...common}
                        action="credit/decision"
                        extra={{ approve: false }}
                        variant="destructive"
                        fields={{ note: true, noteOptional: true }}
                        disabled={pendingCredit.proposedBy === session.accountId}
                        disabledReason={t('incidents.credit.same-admin')}
                        label={t('incidents.credit.reject')}
                        title={t('incidents.credit.reject-title')}
                        done={t('incidents.credit.reject-done')}
                      />
                    </div>
                  ) : (
                    <p className="text-sm text-fg-muted">{t('incidents.credit.needs-approver')}</p>
                  )}
                  {pendingCredit.proposedBy === session.accountId ? (
                    <p className="text-sm text-fg-muted">{t('incidents.credit.same-admin')}</p>
                  ) : null}
                </div>
              </Card>
            ) : null}

            {investigating && pendingCredit === null && manage ? (
              <Card title={t('incidents.resolve.title')}>
                <div className="flex flex-col gap-3">
                  <p className="text-sm text-fg-muted">
                    {incident.creditable === null
                      ? t('incidents.resolve.no-credit-room')
                      : t('incidents.resolve.credit-room', {
                          most: money(incident.creditable),
                          threshold: money(incident.creditApprovalThreshold),
                        })}
                  </p>
                  <div className="flex flex-wrap gap-3">
                    {keys.has(INCIDENT_KEYS.propose) && incident.creditable !== null ? (
                      <IncidentAction
                        {...common}
                        action="credit"
                        variant="primary"
                        fields={{
                          note: true,
                          amount: {
                            max: incident.creditable,
                            signed: false,
                            initial: incident.creditable,
                          },
                        }}
                        label={t('incidents.resolve.credit')}
                        title={t('incidents.resolve.credit-title')}
                        body={t('incidents.resolve.credit-body', {
                          threshold: money(incident.creditApprovalThreshold),
                        })}
                        done={t('incidents.resolve.credit-done')}
                      />
                    ) : null}
                    <IncidentAction
                      {...common}
                      action="resolve"
                      fields={{ note: true }}
                      label={t('incidents.resolve.no-credit')}
                      title={t('incidents.resolve.no-credit-title')}
                      done={t('incidents.resolve.no-credit-done')}
                    />
                  </div>
                </div>
              </Card>
            ) : null}

            {incident.status === 'resolved' || incident.status === 'closed' ? (
              <Card title={t('incidents.outcome.title')}>
                <div className="flex flex-col gap-3">
                  <p>
                    {incident.resolution === 'credit' && incident.credit !== null
                      ? t('incidents.outcome.credit', { amount: money(incident.credit.amount) })
                      : t('incidents.outcome.no-credit')}
                  </p>
                  {incident.resolutionNote === null ? null : (
                    <p className="whitespace-pre-wrap break-words text-fg-muted">
                      {incident.resolutionNote}
                    </p>
                  )}
                  {incident.resolvedBy !== null && incident.resolvedAt !== null ? (
                    <p className="text-sm text-fg-muted">
                      {t('incidents.outcome.by', {
                        name: who(incident.resolvedBy),
                        when: when(incident.resolvedAt),
                      })}
                    </p>
                  ) : null}
                  {manage && incident.status === 'resolved' ? (
                    <div className="flex flex-wrap gap-3">
                      <IncidentAction
                        {...common}
                        action="close"
                        variant="primary"
                        label={t('incidents.outcome.close')}
                        title={t('incidents.outcome.close-title')}
                        body={t('incidents.outcome.close-body')}
                        done={t('incidents.outcome.close-done')}
                      />
                      {incident.resolution === 'credit' ? null : (
                        <IncidentAction
                          {...common}
                          action="reopen"
                          fields={{ note: true }}
                          label={t('incidents.outcome.reopen')}
                          title={t('incidents.outcome.reopen-title')}
                          done={t('incidents.outcome.reopen-done')}
                        />
                      )}
                    </div>
                  ) : null}
                </div>
              </Card>
            ) : null}

            <Card title={t('incidents.detail.evidence')}>
              {incident.evidence.length === 0 ? (
                <p className="text-fg-muted">{t('incidents.detail.no-evidence')}</p>
              ) : (
                <ul className="flex flex-col divide-y divide-line">
                  {incident.evidence.map((item) => (
                    <li key={item.id} className="flex flex-col gap-0.5 py-2">
                      <span className="font-medium">{t(`incidents.evidence.${item.kind}`)}</span>
                      {item.reference === null ? null : item.reference.startsWith('https://') ? (
                        <a
                          className="break-all text-link underline"
                          href={item.reference}
                          rel="noreferrer noopener"
                          target="_blank"
                        >
                          {item.reference}
                        </a>
                      ) : UUID.test(item.reference) ? (
                        <a className="text-link underline" href={`/deliveries/${item.reference}`}>
                          {t('incidents.detail.on-delivery-page')}
                        </a>
                      ) : null}
                      {item.note === null ? null : (
                        <span className="whitespace-pre-wrap break-words text-sm">{item.note}</span>
                      )}
                      <span className="text-xs text-fg-muted">
                        {who(item.addedBy)} · {when(item.addedAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title={t('incidents.detail.timeline')}>
              <ol className="flex flex-col divide-y divide-line">
                {[...incident.activity].reverse().map((item) => (
                  <li key={item.id} className="flex flex-col gap-0.5 py-2">
                    <span className="font-medium">
                      {t.has(`incidents.activity.${item.kind}`)
                        ? t(`incidents.activity.${item.kind}`)
                        : item.kind}
                    </span>
                    {item.note === null ? null : (
                      <span className="whitespace-pre-wrap break-words text-sm">{item.note}</span>
                    )}
                    <span className="text-xs text-fg-muted">
                      {who(item.actor)} · {when(item.occurredAt)}
                    </span>
                  </li>
                ))}
              </ol>
            </Card>
          </div>

          <div className="flex flex-col gap-4">
            <Card title={t('incidents.detail.delivery')}>
              {incident.deliveryId === null ? (
                <p className="text-fg-muted">{t('incidents.no-delivery')}</p>
              ) : (
                <dl className="flex flex-col gap-2">
                  <div>
                    <dt className="text-sm text-fg-muted">{t('incidents.label.delivery')}</dt>
                    <dd>
                      <a className={LINK} href={`/deliveries/${incident.deliveryId}`}>
                        {incident.deliveryNumber === null
                          ? shortId(incident.deliveryId)
                          : `#${incident.deliveryNumber}`}
                      </a>
                    </dd>
                  </div>
                  {incident.sellerName === null ? null : (
                    <div>
                      <dt className="text-sm text-fg-muted">{t('incidents.label.seller')}</dt>
                      <dd className="break-words">{incident.sellerName}</dd>
                    </div>
                  )}
                  {incident.merchantId === null ? null : (
                    <div>
                      <dt className="text-sm text-fg-muted">{t('incidents.label.merchant')}</dt>
                      <dd className="break-words">
                        {names.merchants.get(incident.merchantId) ?? shortId(incident.merchantId)}
                      </dd>
                    </div>
                  )}
                </dl>
              )}
              {incident.deliveryId !== null && manage ? (
                <div className="mt-3">
                  <LinkButton variant="secondary" href={`/deliveries/${incident.deliveryId}`}>
                    {t('incidents.detail.redeliver')}
                  </LinkButton>
                  <p className="mt-1 text-sm text-fg-muted">
                    {t('incidents.detail.redeliver-help')}
                  </p>
                </div>
              ) : null}
            </Card>

            <Card title={t('incidents.courier.title')}>
              {courierId === null ? (
                <p className="text-fg-muted">{t('incidents.courier.none')}</p>
              ) : (
                <div className="flex flex-col gap-3">
                  <a className={LINK} href={`/couriers/${courierId}`}>
                    {names.couriers.get(courierId) ?? shortId(courierId)}
                  </a>
                  {incident.adjustment !== null ? (
                    <p>
                      {t('incidents.courier.adjusted', {
                        amount: money(incident.adjustment.amount),
                        name: who(incident.adjustment.by),
                        when: when(incident.adjustment.at),
                      })}
                    </p>
                  ) : (
                    <p className="text-sm text-fg-muted">{t('incidents.courier.fair-work')}</p>
                  )}
                  {incident.adjustment === null &&
                  manage &&
                  keys.has(INCIDENT_KEYS.adjust) &&
                  (investigating || incident.status === 'resolved') ? (
                    <IncidentAction
                      {...common}
                      action="courier-adjustment"
                      fields={{
                        note: true,
                        amount: { max: incident.adjustmentMax, signed: true },
                      }}
                      label={t('incidents.courier.adjust')}
                      title={t('incidents.courier.adjust-title')}
                      body={t('incidents.courier.adjust-body')}
                      done={t('incidents.courier.adjust-done')}
                    />
                  ) : null}
                </div>
              )}
            </Card>
          </div>
        </div>
      </NoticeProvider>
    </AdminShell>
  );
}
