import { CARD_TABLE, EmptyState, LoadError } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { ActionButton } from '../ops/action-button.tsx';
import { serverGet } from '../server/server-fetch.ts';
import { formatInstant } from '../shared/format.ts';

/** One row of `GET merchant-portal/admin/merchants?state=pending-approval`. */
interface WaitingMerchant {
  readonly merchantId?: string;
  readonly id?: string;
  readonly name: string;
  readonly ownerEmail: string | null;
  readonly businessNumber: string | null;
  readonly createdAt: string;
}

/** Self sign-ups that wait for an admin: approve, or decline with a reason. */
export async function WaitingMerchants({ csrfToken }: { readonly csrfToken: string }) {
  const t = await getTranslations();
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  const read = await serverGet<{
    readonly items?: readonly WaitingMerchant[];
    readonly data?: readonly WaitingMerchant[];
  }>('merchant-portal/admin/merchants?state=pending-approval');
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const merchants = read.body.items ?? read.body.data ?? [];
  if (merchants.length === 0) {
    return (
      <EmptyState
        icon="store"
        title={t('merchants.waiting.empty.title')}
        body={t('merchants.waiting.empty.body')}
      />
    );
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('merchants.waiting.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            {(['name', 'owner', 'number', 'signed-up', 'actions'] as const).map((key) => (
              <th key={key} scope="col" className="px-4 py-3 text-start font-medium">
                {t(`merchants.waiting.column.${key}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {merchants.map((merchant) => {
            const id = merchant.merchantId ?? merchant.id ?? '';
            const name = merchant.name;
            return (
              <tr key={id} className={CARD_TABLE.row}>
                <td className={`${CARD_TABLE.cell} break-words font-medium`}>{name}</td>
                <td
                  className={`${CARD_TABLE.labelled} break-all`}
                  data-label={t('merchants.waiting.column.owner')}
                >
                  {merchant.ownerEmail ?? '-'}
                </td>
                <td
                  className={CARD_TABLE.labelled}
                  data-label={t('merchants.waiting.column.number')}
                >
                  {merchant.businessNumber ?? '-'}
                </td>
                <td
                  className={CARD_TABLE.labelled}
                  data-label={t('merchants.waiting.column.signed-up')}
                >
                  {formatInstant(merchant.createdAt, locale, timeZone)}
                </td>
                <td
                  className={CARD_TABLE.labelled}
                  data-label={t('merchants.waiting.column.actions')}
                >
                  <span className="inline-flex flex-wrap gap-2">
                    <ActionButton
                      variant="primary"
                      label={t('merchants.waiting.approve')}
                      name={t('merchants.waiting.approve-of', { name })}
                      path={`merchant-portal/admin/merchants/${id}/approve`}
                      csrfToken={csrfToken}
                      done={t('merchants.waiting.approved', { name })}
                    />
                    <ActionButton
                      label={t('merchants.waiting.decline')}
                      name={t('merchants.waiting.decline-of', { name })}
                      path={`merchant-portal/admin/merchants/${id}/decline`}
                      csrfToken={csrfToken}
                      done={t('merchants.waiting.declined', { name })}
                      confirm={{
                        title: t('merchants.waiting.decline-of', { name }),
                        body: t('merchants.waiting.decline-body'),
                        action: t('merchants.waiting.decline'),
                        keep: t('ops.cancel'),
                        reason: {
                          label: t('merchants.waiting.reason'),
                          help: t('merchants.waiting.reason-help'),
                          required: t('merchants.waiting.reason-required'),
                        },
                      }}
                    />
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
