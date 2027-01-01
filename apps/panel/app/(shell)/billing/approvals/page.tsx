import { LoadError } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { namesFor } from '../../../../src/deliveries/names.ts';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../../src/ops/notice.tsx';
import { ApprovalsTable, pendingFirst } from '../../../../src/payments/tables.tsx';
import {
  PAYMENT_KEYS,
  PAYMENTS_API,
  type ApprovalRow,
  type PaymentAccountRow,
} from '../../../../src/payments/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('payments.approvals.title') };
}

/** Refunds, terms changes and outside payments waiting for a second admin, pending first. */
export default async function PaymentApprovalsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  const title = t('payments.approvals.title');
  if (!keys.has(PAYMENT_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="payments" />
      </AdminShell>
    );
  }
  const [result, accounts, names] = await Promise.all([
    serverGet<{ readonly approvals: readonly ApprovalRow[] }>(`${PAYMENTS_API}/approvals`),
    // A terms request carries no currency: its account has it.
    serverGet<{ readonly accounts: readonly PaymentAccountRow[] }>(`${PAYMENTS_API}/accounts`),
    namesFor(keys),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  const currency = accounts.kind === 'ok' ? (accounts.body.accounts[0]?.currency ?? null) : null;
  return (
    <AdminShell session={session} activeId="payment-approvals" title={title}>
      <NoticeProvider>
        <div className="mb-4 flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-fg-muted">{t('payments.approvals.intro')}</p>
        </div>
        {result.kind === 'ok' ? (
          <ApprovalsTable
            approvals={pendingFirst(result.body.approvals)}
            merchants={names.merchants}
            accountId={session.accountId}
            canDecide={keys.has(PAYMENT_KEYS.approve)}
            currency={currency}
            csrfToken={session.csrfToken}
          />
        ) : (
          <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
        )}
      </NoticeProvider>
    </AdminShell>
  );
}
