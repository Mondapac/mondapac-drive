import { BackLink, Card, LoadError } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { namesFor } from '../../../../src/deliveries/names.ts';
import { AwardsTable } from '../../../../src/incentives/awards-table.tsx';
import { CampaignActions } from '../../../../src/incentives/campaign-actions.tsx';
import {
  INCENTIVE_KEYS,
  cancellable,
  cursorOf,
  isCampaignId,
  type AwardList,
  type Campaign,
} from '../../../../src/incentives/model.ts';
import {
  BudgetBar,
  RuleSentence,
  ScheduleText,
  StatusBadge,
} from '../../../../src/incentives/parts.tsx';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../../src/ops/notice.tsx';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { whoKey } from '../../../../src/settings/history.ts';
import { formatInstant } from '../../../../src/shared/format.ts';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('incentives.detail.title') };
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[10rem_1fr]">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * One campaign: its rule in words, schedule, budget, who decided it and what it has awarded.
 * A second admin approves or rejects it (`incentives.campaign.approve`).
 */
export default async function CampaignPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly id: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!isCampaignId(id)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  const title = t('incentives.detail.title');
  if (!keys.has(INCENTIVE_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="incentives" title={title}>
        <NoAccess scope="incentives" />
      </AdminShell>
    );
  }
  const cursor = cursorOf((await searchParams)['after']);
  const query = new URLSearchParams({ limit: '50' });
  if (cursor !== null) query.set('cursor', cursor);
  const [read, awards, names] = await Promise.all([
    serverGet<Campaign>(`incentives/admin/campaigns/${id}`),
    serverGet<AwardList>(`incentives/admin/campaigns/${id}/awards?${query.toString()}`),
    namesFor(keys),
  ]);
  if (read.kind === 'signed-out' || awards.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return (
      <AdminShell session={session} activeId="incentives" title={title}>
        <BackLink href="/incentives" label={t('incentives.title')} />
        <LoadError
          message={t(
            read.kind === 'not-found'
              ? 'incentives.error.incentives.campaign.not-found'
              : 'incentives.load-error',
          )}
          retryLabel={t('load.retry')}
        />
      </AdminShell>
    );
  }
  const campaign = read.body;
  const locale = await getLocale();
  const zone = await getTimeZone();
  const who = (accountId: string | null, at: string | null) =>
    t('incentives.detail.by', {
      who: t(`settings.who.${whoKey(accountId, session.accountId)}`),
      when: formatInstant(at, locale, zone),
    });
  const own = campaign.createdBy === session.accountId;
  const deciding = campaign.status === 'pending' && keys.has(INCENTIVE_KEYS.approve);

  return (
    <AdminShell session={session} activeId="incentives" title={campaign.name}>
      <NoticeProvider>
        <div className="mb-4 flex flex-col gap-2">
          <BackLink href="/incentives" label={t('incentives.title')} />
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold">{campaign.name}</h1>
            <StatusBadge status={campaign.status} />
          </div>
          <p className="max-w-2xl text-lg">
            <RuleSentence rule={campaign.rule} currency={campaign.budget.currency} />
          </p>
        </div>
        <div className="flex flex-col gap-4">
          {campaign.status === 'pending' ? (
            <p className="text-sm text-fg-muted">
              {t(own ? 'incentives.detail.own' : 'incentives.detail.second-admin')}
            </p>
          ) : null}
          <CampaignActions
            id={campaign.id}
            mayApprove={deciding && !own}
            mayReject={deciding && !own}
            mayCancel={keys.has(INCENTIVE_KEYS.manage) && cancellable(campaign.status)}
            csrfToken={session.csrfToken}
          />
          <Card title={t('incentives.detail.about')}>
            <dl className="flex flex-col gap-3">
              <Row label={t('incentives.column.kind')}>
                {t(`incentives.kind.${campaign.rule.kind}`)}
              </Row>
              <Row label={t('incentives.column.schedule')}>
                <ScheduleText schedule={campaign.schedule} />
              </Row>
              <Row label={t('incentives.column.areas')}>
                {campaign.areas.length === 0
                  ? t('incentives.all-areas')
                  : campaign.areas.join(', ')}
              </Row>
              <Row label={t('incentives.column.budget')}>
                <div className="max-w-sm">
                  <BudgetBar campaign={campaign} />
                </div>
              </Row>
              <Row label={t('incentives.column.awards')}>
                {t('incentives.detail.totals', {
                  awards: campaign.awards,
                  couriers: campaign.couriers,
                })}
              </Row>
              <Row label={t('incentives.detail.created')}>
                {who(campaign.createdBy, campaign.createdAt)}
              </Row>
              {campaign.decidedAt === null ? null : (
                <Row label={t('incentives.detail.decided')}>
                  {who(campaign.decidedBy, campaign.decidedAt)}
                </Row>
              )}
              {campaign.cancelledAt === null ? null : (
                <Row label={t('incentives.detail.cancelled')}>
                  {who(campaign.cancelledBy, campaign.cancelledAt)}
                </Row>
              )}
              {campaign.decisionNote === null ? null : (
                <Row label={t('incentives.action.note')}>{campaign.decisionNote}</Row>
              )}
            </dl>
          </Card>
          <Card title={t('incentives.awards.title')} flush>
            {awards.kind === 'ok' ? (
              <AwardsTable awards={awards.body.awards} names={Object.fromEntries(names.couriers)} />
            ) : (
              <div className="p-5">
                <LoadError message={t('incentives.load-error')} retryLabel={t('load.retry')} />
              </div>
            )}
          </Card>
          {awards.kind === 'ok' && awards.body.nextCursor !== null ? (
            <a
              className="font-medium text-link underline"
              href={`/incentives/${campaign.id}?after=${encodeURIComponent(awards.body.nextCursor)}`}
            >
              {t('incentives.awards.older')}
            </a>
          ) : null}
        </div>
      </NoticeProvider>
    </AdminShell>
  );
}
