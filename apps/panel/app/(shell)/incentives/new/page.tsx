import { BackLink, Banner, LoadError } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTimeZone, getTranslations } from 'next-intl/server';
import {
  INCENTIVE_KEYS,
  OPEN_SETTINGS,
  campaignsPath,
  formSettingsOf,
  todayIn,
  type CampaignList,
} from '../../../../src/incentives/model.ts';
import { NewCampaignForm } from '../../../../src/incentives/new-campaign-form.tsx';
import { StateBanner } from '../../../../src/incentives/parts.tsx';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SETTINGS_KEYS, type SectionPage } from '../../../../src/settings/types.ts';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('incentives.form.title') };
}

/** A new campaign (`incentives.campaign.manage`), bounded by Settings > Incentives. */
export default async function NewCampaignPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  const title = t('incentives.form.title');
  if (!keys.has(INCENTIVE_KEYS.manage) || !keys.has(INCENTIVE_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="incentives" title={title}>
        <NoAccess scope="incentives" />
      </AdminShell>
    );
  }
  const mayReadSettings = keys.has(SETTINGS_KEYS.view);
  // One row of the list carries the section's state and the Market's currency.
  const [list, section] = await Promise.all([
    serverGet<CampaignList>(campaignsPath('pending', null)),
    mayReadSettings ? serverGet<SectionPage>('settings/admin/sections/incentives') : null,
  ]);
  if (list.kind === 'signed-out' || section?.kind === 'signed-out') redirect('/session-ended');
  const settings =
    section === null ? OPEN_SETTINGS : section.kind === 'ok' ? formSettingsOf(section.body) : null;
  return (
    <AdminShell session={session} activeId="incentives" title={title}>
      <div className="mb-4 flex flex-col gap-1">
        <BackLink href="/incentives" label={t('incentives.title')} />
        <h1 className="text-2xl font-semibold">{title}</h1>
      </div>
      {list.kind !== 'ok' || settings === null ? (
        <LoadError message={t('incentives.load-error')} retryLabel={t('load.retry')} />
      ) : (
        <div className="flex flex-col gap-4">
          {list.body.state === 'on' ? null : <StateBanner state={list.body.state} />}
          {mayReadSettings ? null : <Banner tone="info">{t('incentives.form.no-settings')}</Banner>}
          {list.body.state === 'off' ? null : settings.kinds.length === 0 ? (
            <Banner tone="attention">{t('incentives.form.no-kinds')}</Banner>
          ) : (
            <NewCampaignForm
              settings={settings}
              currency={list.body.currency}
              today={todayIn(await getTimeZone(), new Date())}
              csrfToken={session.csrfToken}
            />
          )}
        </div>
      )}
    </AdminShell>
  );
}
