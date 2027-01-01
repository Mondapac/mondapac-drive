'use client';

import { Banner, Button } from '@mondapac-drive/ui';
import { useCommand } from './command.ts';

/** What the gateway's page sends the admin back to (`?setup=done|cancelled`). */
export function SetupReturn({
  merchantId,
  done,
  canManage,
  csrfToken,
}: {
  readonly merchantId: string;
  readonly done: boolean;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const { t, notify, pending, problem, run } = useCommand(csrfToken);
  if (!done) {
    return <Banner tone="attention">{t('payments.setup.cancelled')}</Banner>;
  }
  return (
    <Banner tone="info" title={t('payments.setup.done-title')}>
      <div className="flex flex-col items-start gap-3">
        <p>{t('payments.setup.done-body')}</p>
        {canManage ? (
          <Button
            variant="secondary"
            loading={pending}
            onClick={() =>
              void run('POST', `accounts/${merchantId}/methods/refresh`, {}).then((result) => {
                if (result !== null) {
                  notify({ tone: 'success', text: t('payments.method.refreshed') });
                }
              })
            }
          >
            {t('payments.method.refresh')}
          </Button>
        ) : null}
        {problem === null ? null : <p role="alert">{problem}</p>}
      </div>
    </Banner>
  );
}
