import { Badge, Card } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { ActionButton } from '../ops/action-button.tsx';
import type { Merchant } from '../ops/types.ts';

/** Suspend or reinstate the client, with what each does said before the button. */
export async function StatusCard({
  merchant,
  canSuspend,
  csrfToken,
}: {
  readonly merchant: Merchant;
  readonly canSuspend: boolean;
  readonly csrfToken: string;
}) {
  const t = await getTranslations();
  const active = merchant.state === 'active';
  const path = `identity/admin/merchants/${merchant.merchantId}`;
  return (
    <Card title={t('api-clients.status.title')}>
      <div className="flex flex-col items-start gap-3">
        <Badge tone={active ? 'success' : 'attention'}>
          {t(`merchants.state.${merchant.state}`)}
        </Badge>
        <p>{t(active ? 'api-clients.status.active' : 'api-clients.status.suspended')}</p>
        {!canSuspend ? (
          <p className="text-sm text-fg-muted">{t('api-clients.status.view-only')}</p>
        ) : active ? (
          <ActionButton
            label={t('merchants.action.suspend')}
            path={`${path}/suspend`}
            csrfToken={csrfToken}
            done={t('merchants.suspend.done', { name: merchant.name })}
            confirm={{
              title: t('merchants.suspend.title', { name: merchant.name }),
              body: t('merchants.suspend.body'),
              action: t('merchants.suspend.action'),
              keep: t('ops.cancel'),
            }}
          />
        ) : (
          <ActionButton
            label={t('merchants.action.reinstate')}
            path={`${path}/reinstate`}
            csrfToken={csrfToken}
            done={t('merchants.reinstated', { name: merchant.name })}
          />
        )}
      </div>
    </Card>
  );
}
