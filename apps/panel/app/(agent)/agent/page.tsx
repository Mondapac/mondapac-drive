import { StatCard, StatGrid } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations, getTimeZone } from 'next-intl/server';
import { ReferralsTable, dayOrInstant } from '../../../src/agents/agent-sections.tsx';
import { PortalPage } from '../../../src/agents/portal-page.tsx';
import { percentText } from '../../../src/agents/rate.ts';
import type { Referral } from '../../../src/agents/types.ts';
import { formatMoney } from '../../../src/ops/money.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('portal.home.title') };
}

/** The agent's home: this month's accruals, the rate (and a change to come) and my shops. */
export default async function AgentHomePage() {
  const t = await getTranslations();
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  return (
    <PortalPage
      activeId="home"
      title={t('portal.home.title')}
      render={async (session, me) => {
        // A suspended agent may read only `agents/me` (403 agents.suspended elsewhere).
        const shops =
          me.status === 'active'
            ? await serverGet<{ readonly items: readonly Referral[] }>('agents/me/shops')
            : null;
        if (shops?.kind === 'signed-out') redirect('/agent/session-ended');
        return (
          <div className="flex flex-col gap-6">
            <p className="text-fg-secondary">
              {t('portal.home.hello', { name: session.displayName })}
            </p>
            <StatGrid label={t('portal.home.figures')}>
              <StatCard
                icon="wallet"
                label={t('portal.home.accrued')}
                value={formatMoney(me.accruedThisMonth, locale)}
                scope={t('portal.home.accrued-scope')}
                href="/agent/earnings"
              />
              <StatCard
                icon="tag"
                label={t('portal.home.rate')}
                value={t('agents.rate.value', { rate: percentText(me.rateBps) })}
                scope={
                  me.nextRate === null
                    ? t('portal.home.rate-scope')
                    : t('agents.rate.next', {
                        rate: percentText(me.nextRate.rateBps),
                        when: dayOrInstant(me.nextRate.effectiveFrom, locale, timeZone),
                      })
                }
              />
              <StatCard
                icon="store"
                label={t('portal.home.shops')}
                value={String(me.referredShops)}
                scope={t('portal.home.shops-scope')}
              />
            </StatGrid>
            {shops === null ? null : (
              <section className="flex flex-col gap-3" aria-labelledby="shops-heading">
                <h2 id="shops-heading" className="text-lg font-semibold">
                  {t('portal.home.shops-title')}
                </h2>
                {shops.kind === 'ok' ? (
                  <ReferralsTable
                    referrals={shops.body.items}
                    otherAgents={[]}
                    canManage={false}
                    csrfToken={session.csrfToken}
                  />
                ) : (
                  <p className="text-fg-muted">{t('identity.error.unknown')}</p>
                )}
              </section>
            )}
          </div>
        );
      }}
    />
  );
}
