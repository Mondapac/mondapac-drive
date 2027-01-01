import { Badge, Card, LoadError, Tabs } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { serverGet } from '../server/server-fetch.ts';
import { formatInstant } from '../shared/format.ts';
import {
  NewKeyButton,
  NewWebhookButton,
  RevokeKeyButton,
  WebhookActions,
} from './developer-actions.tsx';
import type { PortalRole } from './roles.ts';
import {
  listOf,
  type ApiKeyRow,
  type Features,
  type ListAnswer,
  type WebhookRow,
} from './types.ts';

type Tab = 'keys' | 'webhooks' | 'plugins';

export async function DevelopersView({
  tab,
  role,
  features,
  csrfToken,
}: {
  readonly tab: string;
  readonly role: PortalRole;
  readonly features: Features;
  readonly csrfToken: string;
}) {
  const t = await getTranslations('merchantPortal.developers');
  const owner = role === 'owner';
  const tabs: readonly Tab[] = [
    ...(owner && features.apiKeys ? (['keys'] as const) : []),
    ...(features.webhooks ? (['webhooks'] as const) : []),
    ...(owner && features.plugins ? (['plugins'] as const) : []),
  ];
  const active = tabs.find((id) => id === tab) ?? tabs[0];
  return (
    <div className="flex flex-col gap-4">
      <Tabs
        label={t('tabs.label')}
        activeId={active ?? ''}
        items={tabs.map((id) => ({
          id,
          href: `/merchant/developers?tab=${id}`,
          label: t(`tabs.${id}`),
        }))}
      />
      {active === 'keys' ? <Keys csrfToken={csrfToken} /> : null}
      {active === 'webhooks' ? <Webhooks owner={owner} csrfToken={csrfToken} /> : null}
      {active === 'plugins' ? <Plugins /> : null}
    </div>
  );
}

async function Failed() {
  const t = await getTranslations();
  return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
}

const ROW =
  'flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3 last:border-0 last:pb-0';

async function Keys({ csrfToken }: { readonly csrfToken: string }) {
  const t = await getTranslations('merchantPortal.developers.keys');
  const locale = await getLocale();
  const zone = await getTimeZone();
  const read = await serverGet<ListAnswer<ApiKeyRow>>('merchant-portal/keys');
  if (read.kind !== 'ok') return <Failed />;
  const keys = listOf(read.body);
  return (
    <Card>
      <p className="text-fg-secondary">{t('intro')}</p>
      <div>
        <NewKeyButton csrfToken={csrfToken} />
      </div>
      {keys.length === 0 ? (
        <p className="text-fg-muted">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {keys.map((key) => {
            const id = key.keyId ?? key.id ?? '';
            return (
              <li key={id} className={ROW}>
                <span>
                  <span className="font-medium">{key.label}</span>
                  <span className="block text-sm text-fg-muted">
                    {t('created', { when: formatInstant(key.createdAt, locale, zone) })}
                    {key.expiresAt === undefined || key.expiresAt === null
                      ? ''
                      : `. ${t('expires', { when: formatInstant(key.expiresAt, locale, zone) })}`}
                  </span>
                </span>
                <RevokeKeyButton keyId={id} label={key.label} csrfToken={csrfToken} />
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

async function Webhooks({
  owner,
  csrfToken,
}: {
  readonly owner: boolean;
  readonly csrfToken: string;
}) {
  const t = await getTranslations('merchantPortal.developers.webhooks');
  const read = await serverGet<ListAnswer<WebhookRow>>('merchant-portal/webhooks');
  if (read.kind !== 'ok') return <Failed />;
  const hooks = listOf(read.body);
  return (
    <Card>
      <p className="text-fg-secondary">{t('intro')}</p>
      {owner ? (
        <div>
          <NewWebhookButton csrfToken={csrfToken} />
        </div>
      ) : null}
      {hooks.length === 0 ? (
        <p className="text-fg-muted">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {hooks.map((hook) => (
            <li key={hook.id} className={ROW}>
              <span className="min-w-0">
                <span className="block break-all font-medium">{hook.url}</span>
                <span className="block text-sm text-fg-muted">
                  {hook.eventTypes.map((e) => t(`event.${e.replace('.', '-')}`)).join(', ')}
                </span>
                <Badge tone={hook.status === 'active' ? 'success' : 'neutral'}>
                  {t(`status.${hook.status}`)}
                </Badge>
              </span>
              {owner && hook.status === 'active' ? (
                <WebhookActions
                  id={hook.id}
                  url={hook.url}
                  eventTypes={hook.eventTypes}
                  csrfToken={csrfToken}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Static instructions; the plugins live in the repository's `integrations/` folder. */
async function Plugins() {
  const t = await getTranslations('merchantPortal.developers.plugins');
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {(['shopify', 'woocommerce'] as const).map((plugin) => (
        <Card key={plugin} title={t(`${plugin}.title`)}>
          <p className="text-fg-secondary">{t(`${plugin}.intro`)}</p>
          <ol className="list-decimal space-y-2 ps-5">
            {(['one', 'two', 'three', 'four'] as const).map((step) => (
              <li key={step}>{t(`${plugin}.${step}`)}</li>
            ))}
          </ol>
        </Card>
      ))}
    </div>
  );
}
