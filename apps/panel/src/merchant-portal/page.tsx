import { Banner, Card, LoadError } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { NoticeProvider } from '../ops/notice.tsx';
import { serverGet } from '../server/server-fetch.ts';
import { SecondFactorCard } from './account-forms.tsx';
import { merchantNav } from './portal-nav.ts';
import { canSee, portalRole, type PortalRole, type Screen } from './roles.ts';
import { publicConfig, requireMerchantSession } from './session.ts';
import { MerchantShell } from './shell.tsx';
import type { MerchantMe, MerchantSession } from './types.ts';

export interface PortalContext {
  readonly session: MerchantSession;
  readonly me: MerchantMe;
  readonly role: PortalRole;
}

/**
 * A portal page: the session gate, `GET merchant-portal/me`, the shell and the heading. A merchant
 * that is not active sees only its state; where the Market requires a second factor an account
 * without one sees only the enrolment; a screen the role or a feature does not allow says so.
 */
export async function PortalPage({
  screen,
  title,
  intro,
  render,
}: {
  readonly screen: Screen;
  readonly title: string;
  readonly intro?: string;
  readonly render: (context: PortalContext) => Promise<ReactNode>;
}) {
  const gate = await requireMerchantSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const me = await serverGet<MerchantMe>('merchant-portal/me');
  if (me.kind === 'signed-out') redirect('/merchant/session-ended');
  if (me.kind !== 'ok') {
    const message =
      me.kind === 'forbidden' ? t('merchantPortal.state.unavailable') : t('identity.error.unknown');
    return (
      <MerchantShell
        session={session}
        items={[]}
        activeId={screen}
        title={title}
        merchantName={null}
      >
        <LoadError message={message} retryLabel={t('load.retry')} />
      </MerchantShell>
    );
  }
  const data = me.body;
  const role = portalRole(data.role);
  const state = data.merchant.state;
  let body: ReactNode;
  let items = merchantNav(role, data.features);
  if (state !== 'active') {
    items = [];
    const key = state === 'pending-approval' || state === 'pending-verification' ? state : 'closed';
    body = (
      <Card title={t(`merchantPortal.state.${key}.title`)}>
        <p className="text-fg-secondary">{t(`merchantPortal.state.${key}.body`)}</p>
        {state === 'declined' && data.merchant.declineReason ? (
          <p>{t('merchantPortal.state.reason', { reason: data.merchant.declineReason })}</p>
        ) : null}
      </Card>
    );
  } else if (!session.secondFactor && (await publicConfig())?.secondFactor === 'required') {
    items = [];
    body = (
      <div className="flex flex-col gap-4">
        <Banner tone="attention">{t('merchantPortal.account.second-factor.required')}</Banner>
        <SecondFactorCard enrolled={false} required csrfToken={session.csrfToken} />
      </div>
    );
  } else if (!canSee(screen, role, data.features)) {
    body = <Banner tone="attention">{t('merchantPortal.state.not-allowed')}</Banner>;
  } else {
    body = await render({ session, me: data, role });
  }
  return (
    <MerchantShell
      session={session}
      items={items}
      activeId={screen}
      title={title}
      merchantName={data.merchant.name}
    >
      <NoticeProvider>
        <div className="mb-4 flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          {intro === undefined ? null : <p className="text-fg-muted">{intro}</p>}
        </div>
        {body}
      </NoticeProvider>
    </MerchantShell>
  );
}
