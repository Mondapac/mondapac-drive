import { Badge, Card } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { NoticeProvider } from '../ops/notice.tsx';
import { serverGet } from '../server/server-fetch.ts';
import { ChargeNowButton, MarkPaidButton } from './money-actions.tsx';
import { CHARGE_TONE } from './tables.tsx';
import { PAYMENT_KEYS, PAYMENTS_API, type ChargeRow } from './types.ts';

/** A charge that is done or on its way: asking again would only be refused. */
const BUSY: readonly ChargeRow['status'][] = ['sending', 'processing', 'succeeded'];

/**
 * The "Payment" area of an issued statement: where its charge stands, "Charge now"
 * (billing.payment.charge) and "Record paid outside Drive" (billing.payment.approve).
 */
export async function StatementPayment({
  statementId,
  merchantId,
  issued,
  permissionKeys,
  csrfToken,
}: {
  readonly statementId: string;
  readonly merchantId: string;
  readonly issued: boolean;
  readonly permissionKeys: readonly string[];
  readonly csrfToken: string;
}) {
  const view = permissionKeys.includes(PAYMENT_KEYS.view);
  const charge = permissionKeys.includes(PAYMENT_KEYS.charge);
  const approve = permissionKeys.includes(PAYMENT_KEYS.approve);
  if (!issued || !(view || charge || approve)) return null;
  const t = await getTranslations('payments');
  const read = view
    ? await serverGet<{ readonly charges: readonly ChargeRow[] }>(
        `${PAYMENTS_API}/charges?merchantId=${encodeURIComponent(merchantId)}`,
      )
    : null;
  // Newest first, so the first is where the statement stands now.
  const latest =
    read?.kind === 'ok'
      ? read.body.charges.find((row) => row.statementId === statementId)
      : undefined;
  const busy = latest !== undefined && BUSY.includes(latest.status);
  return (
    <NoticeProvider>
      <div className="mb-6">
        <Card title={t('statement.title')}>
          <div className="flex flex-wrap items-center gap-3">
            <p className="me-auto flex flex-wrap items-center gap-2 text-sm text-fg-muted">
              {read !== null && read.kind !== 'ok' ? t('statement.unknown') : null}
              {read?.kind === 'ok' && latest === undefined ? t('statement.none') : null}
              {latest === undefined ? null : (
                <Badge tone={CHARGE_TONE[latest.status]}>
                  {t(`charge.status.${latest.status}`)}
                </Badge>
              )}
              {view ? (
                <a
                  className="inline-flex min-h-12 items-center font-medium text-link underline"
                  href={`/billing/accounts/${merchantId}`}
                >
                  {t('statement.account')}
                </a>
              ) : null}
            </p>
            {charge && !busy ? (
              <ChargeNowButton statementId={statementId} csrfToken={csrfToken} />
            ) : null}
            {approve && latest?.status !== 'succeeded' ? (
              <MarkPaidButton statementId={statementId} csrfToken={csrfToken} />
            ) : null}
          </div>
        </Card>
      </div>
    </NoticeProvider>
  );
}
