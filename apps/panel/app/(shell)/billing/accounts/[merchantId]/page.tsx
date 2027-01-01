import { BackLink, Badge, Banner, LoadError, StatCard, StatGrid } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { namesFor } from '../../../../../src/deliveries/names.ts';
import { NoAccess } from '../../../../../src/ops/no-access.tsx';
import { formatMoney } from '../../../../../src/ops/money.ts';
import { NoticeProvider } from '../../../../../src/ops/notice.tsx';
import { UUID } from '../../../../../src/ops/types.ts';
import { CreditHoldCard } from '../../../../../src/payments/credit-hold-card.tsx';
import { MethodsCard } from '../../../../../src/payments/methods-card.tsx';
import { TermsRequestButton, TopUpButton } from '../../../../../src/payments/money-actions.tsx';
import { gatewayOptions } from '../../../../../src/payments/reads.ts';
import { SetupReturn } from '../../../../../src/payments/setup-return.tsx';
import {
  ApprovalsTable,
  ChargesTable,
  pendingFirst,
  WalletTable,
} from '../../../../../src/payments/tables.tsx';
import {
  PAYMENT_KEYS,
  PAYMENTS_API,
  type PaymentAccountDetail,
} from '../../../../../src/payments/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { shortId } from '../../../../../src/shared/short-id.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('payments.detail.title') };
}

/** One merchant's payment account: terms, methods, credit hold, charges, wallet, requests. */
export default async function PaymentAccountPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly merchantId: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { merchantId: rawId } = await params;
  if (!UUID.test(rawId)) notFound();
  const merchantId = rawId.toLowerCase();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  if (!keys.has(PAYMENT_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={t('payments.detail.title')}>
        <NoAccess scope="payments" />
      </AdminShell>
    );
  }
  const [result, names] = await Promise.all([
    serverGet<PaymentAccountDetail>(`${PAYMENTS_API}/accounts/${merchantId}`),
    namesFor(keys),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'not-found') notFound();
  const name = names.merchants.get(merchantId) ?? shortId(merchantId);
  const back = <BackLink href="/billing/accounts" label={t('payments.list.title')} />;
  if (result.kind !== 'ok') {
    return (
      <AdminShell session={session} activeId="payment-accounts" title={name}>
        {back}
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </AdminShell>
    );
  }
  const account = result.body;
  const locale = await getLocale();
  const money = (amount: string) => formatMoney({ amount, currency: account.currency }, locale);
  const prepaid = account.terms === 'prepaid';
  const setup = (await searchParams)['setup'];
  const canApprove = keys.has(PAYMENT_KEYS.approve);
  const gateways = canApprove ? await gatewayOptions(session.permissionKeys, account.gateway) : [];
  const gatewayName = t(`payments.gateway.${account.gateway}`);
  return (
    <AdminShell session={session} activeId="payment-accounts" title={name}>
      <NoticeProvider>
        {back}
        <div className="mb-4 mt-2 flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="flex flex-wrap items-center gap-3 break-words text-2xl font-semibold">
              {name}
              {account.held ? <Badge tone="critical">{t('payments.hold.held')}</Badge> : null}
            </h1>
            <p className="text-fg-muted">
              {t(prepaid ? 'payments.detail.prepaid-line' : 'payments.detail.postpaid-line', {
                gateway: gatewayName,
                days: account.termsDays,
              })}{' '}
              {t(account.autoCharge ? 'payments.detail.auto-on' : 'payments.detail.auto-off')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {canApprove ? (
              <TermsRequestButton
                merchantId={merchantId}
                current={account}
                gateways={gateways}
                csrfToken={session.csrfToken}
              />
            ) : null}
            {prepaid && keys.has(PAYMENT_KEYS.charge) ? (
              <TopUpButton
                merchantId={merchantId}
                currency={account.currency}
                csrfToken={session.csrfToken}
              />
            ) : null}
          </div>
        </div>
        {typeof setup === 'string' && (setup === 'done' || setup === 'cancelled') ? (
          <div className="mb-4">
            <SetupReturn
              merchantId={merchantId}
              done={setup === 'done'}
              canManage={keys.has(PAYMENT_KEYS.manage)}
              csrfToken={session.csrfToken}
            />
          </div>
        ) : null}
        {account.gatewayReady ? null : (
          <div className="mb-4">
            <Banner
              tone="attention"
              title={t('payments.detail.not-ready-title', { gateway: gatewayName })}
            >
              {t('payments.detail.not-ready-body')}
            </Banner>
          </div>
        )}
        <div className="mb-6">
          <StatGrid label={t('payments.detail.money')}>
            {prepaid ? (
              <StatCard
                icon="wallet"
                label={t('payments.detail.balance')}
                value={money(account.walletBalance)}
                scope={t('payments.detail.balance-scope')}
              />
            ) : (
              <StatCard
                icon="file-text"
                label={t('payments.detail.unpaid')}
                value={money(account.unpaid)}
                scope={t('payments.detail.unpaid-scope')}
              />
            )}
            <StatCard
              icon="package"
              label={t('payments.detail.open-fees')}
              value={money(account.openFees)}
              scope={t('payments.detail.open-fees-scope')}
            />
            <StatCard
              icon="shield-check"
              label={t('payments.detail.limit')}
              value={money(account.creditLimit)}
              scope={t(
                prepaid
                  ? 'payments.detail.limit-scope-prepaid'
                  : 'payments.detail.limit-scope-postpaid',
              )}
            />
          </StatGrid>
        </div>
        <div className="grid items-start gap-6 xl:grid-cols-2">
          <MethodsCard
            merchantId={merchantId}
            methods={account.methods}
            canManage={keys.has(PAYMENT_KEYS.manage)}
            gatewayReady={account.gatewayReady}
            csrfToken={session.csrfToken}
          />
          <CreditHoldCard
            merchantId={merchantId}
            held={account.held}
            manualHold={account.manualHold}
            manualHoldReason={account.manualHoldReason}
            ruleHold={account.ruleHold}
            canManage={keys.has(PAYMENT_KEYS.manage)}
            csrfToken={session.csrfToken}
          />
        </div>
        <section aria-labelledby="account-charges" className="mt-6 flex flex-col gap-3">
          <h2 id="account-charges" className="text-lg font-semibold">
            {t('payments.charge.title')}
          </h2>
          <ChargesTable
            charges={account.charges}
            canRefund={canApprove}
            csrfToken={session.csrfToken}
          />
        </section>
        {prepaid || account.walletEntries.length > 0 ? (
          <section aria-labelledby="account-wallet" className="mt-6 flex flex-col gap-3">
            <h2 id="account-wallet" className="text-lg font-semibold">
              {t('payments.wallet.title')}
            </h2>
            <WalletTable entries={account.walletEntries} />
          </section>
        ) : null}
        <section aria-labelledby="account-requests" className="mt-6 flex flex-col gap-3">
          <h2 id="account-requests" className="text-lg font-semibold">
            {t('payments.approval.title')}
          </h2>
          <ApprovalsTable
            approvals={pendingFirst(account.approvals)}
            merchants={null}
            accountId={session.accountId}
            canDecide={canApprove}
            currency={account.currency}
            csrfToken={session.csrfToken}
          />
        </section>
      </NoticeProvider>
    </AdminShell>
  );
}
