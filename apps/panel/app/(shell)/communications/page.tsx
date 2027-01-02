import { LoadError, Tabs } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ReportsTable, RelaysTable } from '../../../src/communications/lists.tsx';
import type { MessageReport, Page, RelayRequest } from '../../../src/communications/types.ts';
import { apiPathOf, hrefOf, tabsFor, viewOf } from '../../../src/communications/view.ts';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../src/ops/notice.tsx';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('communications.title') };
}

/**
 * The two queues of calls and chat (handoff 90): reported messages, and relay requests (a courier
 * could not reach a recipient through masking). The API checks each key again.
 */
export default async function CommunicationsPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const tabs = tabsFor(new Set(session.permissionKeys));
  const view = viewOf(await searchParams, tabs);
  const title = t('communications.title');
  if (view === null) {
    return (
      <AdminShell session={session} activeId="communications" title={title}>
        <NoAccess scope="communications" />
      </AdminShell>
    );
  }
  const result = await serverGet<Page<MessageReport | RelayRequest>>(apiPathOf(view));
  if (result.kind === 'signed-out') redirect('/session-ended');
  const states = [false, true] as const;
  const stateKey = (done: boolean) =>
    done ? (view.tab === 'reports' ? 'resolved' : 'closed') : 'open';
  return (
    <AdminShell session={session} activeId="communications" title={title}>
      <div className="mb-4 flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="text-fg-muted">{t('communications.intro')}</p>
      </div>
      <div className="mb-4">
        <Tabs
          label={t('communications.tabs.label')}
          activeId={view.tab}
          items={tabs.map((id) => ({
            id,
            href: hrefOf(id),
            label: t(`communications.tabs.${id}`),
          }))}
        />
      </div>
      <nav aria-label={t('communications.show.label')} className="mb-3 flex gap-4">
        {states.map((done) => (
          <a
            key={String(done)}
            href={hrefOf(view.tab, done)}
            aria-current={view.done === done ? 'page' : undefined}
            className={`inline-flex min-h-12 items-center ${
              view.done === done ? 'font-semibold text-fg' : 'text-link underline'
            }`}
          >
            {t(`communications.show.${stateKey(done)}`)}
          </a>
        ))}
      </nav>
      <NoticeProvider>
        {result.kind !== 'ok' ? (
          <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
        ) : view.tab === 'reports' ? (
          <ReportsTable
            reports={result.body.items as readonly MessageReport[]}
            done={view.done}
            csrfToken={session.csrfToken}
          />
        ) : (
          <RelaysTable
            relays={result.body.items as readonly RelayRequest[]}
            done={view.done}
            csrfToken={session.csrfToken}
          />
        )}
      </NoticeProvider>
      {result.kind === 'ok' && result.body.next !== null ? (
        <p className="mt-3">
          <a
            className="inline-flex min-h-12 items-center font-medium text-link underline"
            href={hrefOf(view.tab, view.done, result.body.next)}
          >
            {t('communications.more')}
          </a>
        </p>
      ) : null}
    </AdminShell>
  );
}
