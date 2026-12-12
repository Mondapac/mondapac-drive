import { Badge, Card, DataList, LoadError } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { PasswordCard } from '../../../../src/profile/password-card.tsx';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { panelConfig } from '../../../../src/server/config.ts';
import { requireSession } from '../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations('security');
  return { title: t('title') };
}

/**
 * Account security (package 72, the account menu as the marketplace admin's): two-step sign-in
 * and the password, opened from the account menu next to My profile and Signed-in devices.
 */
export default async function SecurityPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('profile.unavailable')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const title = t('security.title');
  const config = panelConfig();
  return (
    <AdminShell session={session} activeId="account" title={title}>
      <h1 className="mb-4 text-2xl font-semibold">{title}</h1>
      <div className="flex flex-col gap-6">
        <Card title={t('security.two-step')}>
          <div id="setting-two-step">
            <DataList
              missing={t('profile.missing')}
              rows={[
                {
                  label: t('profile.two-step'),
                  value: session.secondFactorActive ? (
                    <Badge tone="success">{t('profile.two-step-on')}</Badge>
                  ) : (
                    <Badge tone="attention">{t('profile.two-step-off')}</Badge>
                  ),
                },
              ]}
            />
            <p className="mt-3 text-sm text-fg-muted">{t('security.two-step-help')}</p>
          </div>
        </Card>
        <PasswordCard
          csrfToken={session.csrfToken}
          passwordMin={config.passwordMinLength}
          passwordMax={config.passwordMaxLength}
        />
      </div>
    </AdminShell>
  );
}
