import { StatCard, StatGrid } from '@mondapac-drive/ui';
import { getLocale, getTranslations, getTimeZone } from 'next-intl/server';
import { dayOrInstant } from '../../../src/agents/agent-sections.tsx';
import { PortalPage } from '../../../src/agents/portal-page.tsx';
import { PayoutAccountCard, ReferralCodeCard } from '../../../src/agents/portal-referral.tsx';
import { percentText } from '../../../src/agents/rate.ts';
import { formatMoney } from '../../../src/ops/money.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('portal.home.title') };
}

/** The agent's home: this month's accruals, the rate (and a change to come) and recruited drivers, referral code and payout account. */
export default async function AgentHomePage() {
  const t = await getTranslations();
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  return (
    <PortalPage
      activeId="home"
      title={t('portal.home.title')}
      render={(session, me) =>
        Promise.resolve(
          <div className="flex flex-col gap-6">
            <p className="text-fg-secondary">
              {t('portal.home.hello', { name: session.displayName })}
            </p>
            <ReferralCodeCard code={me.referralCode} />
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
                icon="users"
                label={t('portal.home.drivers')}
                value={String(me.referredDrivers)}
                scope={t('portal.home.drivers-scope')}
                href="/agent/drivers"
              />
            </StatGrid>
            <PayoutAccountCard status={me.payoutAccount} csrfToken={session.csrfToken} />
          </div>,
        )
      }
    />
  );
}
