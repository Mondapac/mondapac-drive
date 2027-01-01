import { Badge, Banner, Card, LoadError, type BadgeTone } from '@mondapac-drive/ui';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { HelpPreview } from '../../../../src/assistant/help-preview.tsx';
import { ASSISTANT_PATHS } from '../../../../src/assistant/state.ts';
import { RolesNoAccess } from '../../../../src/roles/roles-page-gate.tsx';
import { GeofenceSummaryCard } from '../../../../src/places/geofence-summary-card.tsx';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { mapConfig } from '../../../../src/server/map-config.ts';
import { baseMapFor } from '../../../../src/server/map-data.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';
import type { BoundaryMap } from '../../../../src/settings/boundary-editor.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { AiStatusCard, type AiStatus } from '../../../../src/settings/ai-status.tsx';
import { ChangeAction } from '../../../../src/settings/change-actions.tsx';
import { changedPaths, whoKey } from '../../../../src/settings/history.ts';
import { fieldOf, isSettingPage } from '../../../../src/settings/pages.ts';
import { SMART_IDS } from '../../../../src/settings/smart-state.ts';
import { TRANSLATIONS_PATH } from '../../../../src/settings/sms-translations.ts';
import { SettingsForm } from '../../../../src/settings/settings-form.tsx';
import {
  MANAGE_KEY,
  SETTINGS_KEYS,
  type ChangeStatus,
  type SectionPage,
  type SettingChange,
} from '../../../../src/settings/types.ts';
import { tomorrowIn } from '../../../../src/settings/when.ts';
import { formatInstant } from '../../../../src/shared/format.ts';

/** The history's names of Settings > AI's structured leaves (handoff 84). */
const AI_LABELS: Readonly<Record<string, string>> = {
  'ai.capabilities': 'capabilities',
  'ai.caps.capabilityDayMicroUsd': 'capability-day',
  'ai.models.write': 'models',
  'ai.outsideRegion': 'outside-region',
  'ai.routes': 'routes',
};

const STATUS_TONE: Readonly<Record<ChangeStatus, BadgeTone>> = {
  pending: 'attention',
  approved: 'success',
  rejected: 'critical',
  withdrawn: 'neutral',
};

export async function generateMetadata({
  params,
}: {
  readonly params: Promise<{ readonly section: string }>;
}) {
  const { section } = await params;
  const t = await getTranslations();
  return {
    title: isSettingPage(section) ? t(`settings.hub.link.${section}`) : t('settings.title'),
  };
}

/** Settings > Assistant's "Try it" box, fed from the saved values. */
function AssistantPreview({
  leaves,
  csrfToken,
}: {
  readonly leaves: SectionPage['leaves'];
  readonly csrfToken: string;
}) {
  const value = (path: string) => leaves.find((leaf) => leaf.path === path)?.value;
  const articles = value(ASSISTANT_PATHS.articles);
  const first = Array.isArray(articles)
    ? (articles[0] as { readonly locale?: string } | undefined)?.locale
    : undefined;
  const length = value('assistant.courierHelp.maxQuestionLength');
  return (
    <div className="mt-6">
      <HelpPreview
        initialLocale={first ?? 'en'}
        helpOn={value('assistant.courierHelp.enabled') === true}
        maxQuestionLength={typeof length === 'number' ? length : 200}
        csrfToken={csrfToken}
      />
    </div>
  );
}

/**
 * One settings page of package 69 (rate card, dispatch rules, service areas ...): the values in
 * force over the Market file's defaults, a change waiting for a second admin, changes that start
 * later, the history, and the form. The API decides every command; the page only hides what the
 * admin's keys cannot do.
 */
export default async function SettingsSectionPage({
  params,
}: {
  readonly params: Promise<{ readonly section: string }>;
}) {
  const { section } = await params;
  if (!isSettingPage(section)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = session.permissionKeys;
  if (!keys.includes(SETTINGS_KEYS.view)) return <RolesNoAccess session={session} />;
  const result = await serverGet<SectionPage>(`settings/admin/sections/${section}`);
  if (result.kind === 'signed-out') redirect('/session-ended');
  const title = t(`settings.hub.link.${section}`);
  if (result.kind !== 'ok') {
    return (
      <SettingsShell session={session} linkId={section} title={title}>
        <h1 className="mb-4 text-2xl font-semibold">{title}</h1>
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </SettingsShell>
    );
  }
  const page = result.body;
  const locale = await getLocale();
  const zone = await getTimeZone();
  const at = (iso: string | null) => formatInstant(iso, locale, zone);
  const who = (accountId: string | null) =>
    t(`settings.who.${whoKey(accountId, session.accountId)}`);
  const canEdit = keys.includes(MANAGE_KEY[page.category]);
  // Service area boundaries are drawn on the panel's own base map (package 61).
  let boundaryMap: BoundaryMap | null = null;
  if (page.section === 'service-areas') {
    const host = panelHostFor(panelConfig(), (await headers()).get('host'));
    const setup = mapConfig();
    const center = host === undefined ? undefined : setup.centers[host.marketId];
    const baseMap = baseMapFor(setup, host?.marketId);
    if (center !== undefined && baseMap !== null) {
      boundaryMap = { baseMap, center, zoom: setup.zoom };
    }
  }
  // Settings > AI (handoff 84): the gateway's state beside the form; a failed read shows as such.
  let aiStatus: AiStatus | null = null;
  if (page.section === 'ai') {
    const read = await serverGet<AiStatus>('settings/admin/ai/status');
    aiStatus = read.kind === 'ok' ? read.body : null;
  }
  const base = `settings/admin/${page.category}/changes`;
  const postcodes = new Map(page.context.areas.map((area) => [area.code, area.postcodes]));
  const labelOf = (path: string) => {
    if (path === 'delivery.operatingHours') return t('settings.field.hours');
    if (path === TRANSLATIONS_PATH) return t('settings.sms-translations.title');
    if (path === ASSISTANT_PATHS.articles) return t('assistant.articles.title');
    if (path === ASSISTANT_PATHS.languages) return t('assistant.languages.title');
    if (path === 'forecasting.events') return t('settings.forecast-events.title');
    const aiId = AI_LABELS[path];
    if (aiId !== undefined) return t(`settings.ai.label.${aiId}`);
    const smartId = SMART_IDS[path];
    if (smartId !== undefined) return t(`settings.smart.label.${smartId}`);
    const spec = fieldOf(path, postcodes);
    return spec === null ? path : t(spec.labelKey, spec.labelValues);
  };
  const what = (change: SettingChange) => {
    const paths = changedPaths(change);
    return paths.length === 0 ? t('settings.back-to-defaults') : paths.map(labelOf).join(', ');
  };
  const { pending } = page;
  const mayDecide =
    pending !== null &&
    keys.includes(SETTINGS_KEYS.pricingApprove) &&
    pending.proposedBy !== session.accountId;

  return (
    <SettingsShell session={session} linkId={section} title={title}>
      <div className="mb-4 flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="text-fg-muted">{t(`settings.hub.about.${section}`)}</p>
        <p className="text-sm text-fg-muted">
          {page.inForce === null
            ? t('settings.in-force.defaults')
            : t('settings.in-force.since', {
                when: at(page.inForce.effectiveFrom),
                who: who(page.inForce.decidedBy ?? page.inForce.proposedBy),
              })}
          {page.needsApproval ? ` ${t('settings.two-person')}` : ''}
        </p>
        {section === 'recipient-texts' ? (
          <p className="text-sm text-fg-muted">{t('settings.sms-rules')}</p>
        ) : null}
        {canEdit ? null : <p className="text-sm text-fg-muted">{t('settings.view-only')}</p>}
      </div>

      {pending === null ? null : (
        <div className="mb-4">
          <Banner tone="attention" title={t('settings.pending.title')}>
            <div className="flex flex-col gap-3">
              <p>
                {t('settings.pending.body', {
                  who: who(pending.proposedBy),
                  when: at(pending.proposedAt),
                  starts: at(pending.effectiveFrom),
                })}
              </p>
              <p>{t('settings.pending.what', { fields: what(pending) })}</p>
              {pending.note === null ? null : (
                <p>{t('settings.pending.note', { note: pending.note })}</p>
              )}
              {pending.proposedBy === session.accountId ? (
                <p className="text-sm">{t('settings.pending.yours')}</p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {mayDecide ? (
                  <>
                    <ChangeAction
                      decision="approve"
                      variant="primary"
                      path={`${base}/${pending.id}/approve`}
                      csrfToken={session.csrfToken}
                    />
                    <ChangeAction
                      decision="reject"
                      path={`${base}/${pending.id}/reject`}
                      csrfToken={session.csrfToken}
                    />
                  </>
                ) : null}
                {canEdit && pending.proposedBy === session.accountId ? (
                  <ChangeAction
                    decision="withdraw"
                    path={`${base}/${pending.id}/withdraw`}
                    csrfToken={session.csrfToken}
                  />
                ) : null}
              </div>
            </div>
          </Banner>
        </div>
      )}

      {page.scheduled.length === 0 ? null : (
        <div className="mb-4">
          <Card title={t('settings.scheduled.title')}>
            <ul className="flex flex-col gap-3">
              {page.scheduled.map((change) => (
                <li
                  key={change.id}
                  className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3 last:border-0 last:pb-0"
                >
                  <span>
                    {t('settings.scheduled.row', {
                      starts: at(change.effectiveFrom),
                      fields: what(change),
                    })}
                  </span>
                  {canEdit && !page.needsApproval ? (
                    <ChangeAction
                      decision="withdraw"
                      path={`${base}/${change.id}/withdraw`}
                      csrfToken={session.csrfToken}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      {page.section === 'ai' ? (
        <div className="mb-4">
          <AiStatusCard status={aiStatus} />
        </div>
      ) : null}

      {page.section === 'places' ? <GeofenceSummaryCard /> : null}

      <SettingsForm
        page={page}
        aiFamilies={aiStatus?.models.map((model) => model.family) ?? []}
        aiRoutes={aiStatus?.routes ?? []}
        canEdit={canEdit}
        csrfToken={session.csrfToken}
        tomorrowLocal={tomorrowIn(zone, new Date())}
        map={boundaryMap}
      />

      {page.section === 'assistant' ? (
        <AssistantPreview leaves={page.leaves} csrfToken={session.csrfToken} />
      ) : null}

      <div className="mt-6">
        <Card title={t('settings.history.title')} flush>
          {page.history.length === 0 ? (
            <p className="p-5 text-fg-muted">{t('settings.history.empty')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <thead className="bg-subtle text-fg-muted">
                  <tr>
                    <th scope="col" className="px-4 py-2 text-start font-medium">
                      {t('settings.history.status')}
                    </th>
                    <th scope="col" className="px-4 py-2 text-start font-medium">
                      {t('settings.history.what')}
                    </th>
                    <th scope="col" className="px-4 py-2 text-start font-medium">
                      {t('settings.history.starts')}
                    </th>
                    <th scope="col" className="px-4 py-2 text-start font-medium">
                      {t('settings.history.proposed')}
                    </th>
                    <th scope="col" className="px-4 py-2 text-start font-medium">
                      {t('settings.history.decided')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {page.history.map((change) => (
                    <tr key={change.id} className="border-t border-line align-top">
                      <td className="px-4 py-2">
                        <Badge tone={STATUS_TONE[change.status]}>
                          {t(`settings.status.${change.status}`)}
                        </Badge>
                      </td>
                      <td className="px-4 py-2">
                        {what(change)}
                        {change.note === null ? null : (
                          <span className="block text-fg-muted">{change.note}</span>
                        )}
                      </td>
                      <td className="px-4 py-2">{at(change.effectiveFrom)}</td>
                      <td className="px-4 py-2">
                        {who(change.proposedBy)}
                        <span className="block text-fg-muted">{at(change.proposedAt)}</span>
                      </td>
                      <td className="px-4 py-2">
                        {change.decidedAt === null ? (
                          '-'
                        ) : (
                          <>
                            {who(change.decidedBy)}
                            <span className="block text-fg-muted">{at(change.decidedAt)}</span>
                            {change.decisionNote === null ? null : (
                              <span className="block text-fg-muted">{change.decisionNote}</span>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </SettingsShell>
  );
}
