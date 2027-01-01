import { LinkButton, LoadError, Tabs } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CampaignsTable } from '../../../src/incentives/campaigns-table.tsx';
import {
  INCENTIVE_KEYS,
  LIST_TABS,
  campaignsPath,
  cursorOf,
  newestFirst,
  tabOf,
  type CampaignList,
  type ListTab,
  type TierOverview,
} from '../../../src/incentives/model.ts';
import { StateBanner } from '../../../src/incentives/parts.tsx';
import { TiersCard } from '../../../src/incentives/tiers-card.tsx';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('incentives.title') };
}

/**
 * Courier incentive campaigns (handoff 98) and the tiers. Reading needs
 * `incentives.campaign.view`, a new campaign `incentives.campaign.manage`.
 */
export default async function IncentivesPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  const title = t('incentives.title');
  if (!keys.has(INCENTIVE_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="incentives" title={title}>
        <NoAccess scope="incentives" />
      </AdminShell>
    );
  }
  const params = await searchParams;
  const tab = tabOf(params['tab']);
  const statuses = LIST_TABS[tab];
  // "Older" pages carry one cursor per status; a status without one has no older campaigns.
  const cursors = statuses.map((status) => cursorOf(params[`after-${status}`]));
  const older = cursors.some((cursor) => cursor !== null);
  const [reads, tiers] = await Promise.all([
    Promise.all(
      statuses.map((status, index) =>
        older && cursors[index] === null
          ? Promise.resolve(null)
          : serverGet<CampaignList>(campaignsPath(status, cursors[index] ?? null)),
      ),
    ),
    serverGet<TierOverview>('incentives/admin/tiers'),
  ]);
  const answered = reads.filter((read) => read !== null);
  if (answered.some((read) => read.kind === 'signed-out') || tiers.kind === 'signed-out') {
    redirect('/session-ended');
  }
  const lists = answered.flatMap((read) => (read.kind === 'ok' ? [read.body] : []));
  const failed = lists.length !== answered.length;
  const state = lists[0]?.state;
  const next = new URLSearchParams({ tab });
  reads.forEach((read, index) => {
    if (read?.kind === 'ok' && read.body.nextCursor !== null) {
      next.set(`after-${statuses[index] as string}`, read.body.nextCursor);
    }
  });

  return (
    <AdminShell session={session} activeId="incentives" title={title}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-fg-muted">{t('incentives.intro')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <LinkButton href="/incentives/report" variant="secondary">
            {t('incentives.report.link')}
          </LinkButton>
          {keys.has(INCENTIVE_KEYS.manage) && state !== undefined && state !== 'off' ? (
            <LinkButton href="/incentives/new">{t('incentives.new')}</LinkButton>
          ) : null}
        </div>
      </div>
      <div className="flex flex-col gap-4">
        {state === undefined ? null : <StateBanner state={state} />}
        <Tabs
          label={t('incentives.tabs.label')}
          activeId={tab}
          items={(Object.keys(LIST_TABS) as ListTab[]).map((id) => ({
            id,
            label: t(`incentives.tabs.${id}`),
            href: `/incentives?tab=${id}`,
          }))}
        />
        {failed ? (
          <LoadError message={t('incentives.load-error')} retryLabel={t('load.retry')} />
        ) : (
          <CampaignsTable
            campaigns={newestFirst(lists.flatMap((list) => list.campaigns))}
            tab={tab}
          />
        )}
        {[...next.keys()].length > 1 ? (
          <a className="font-medium text-link underline" href={`/incentives?${next.toString()}`}>
            {t('incentives.older')}
          </a>
        ) : null}
        {tiers.kind === 'ok' ? (
          <TiersCard tiers={tiers.body} />
        ) : (
          <LoadError message={t('incentives.tiers.load-error')} retryLabel={t('load.retry')} />
        )}
      </div>
    </AdminShell>
  );
}
