import { CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { ActionButton } from '../ops/action-button.tsx';
import type { ApiKey } from '../ops/types.ts';
import { formatInstant } from '../shared/format.ts';
import { EditAccessButton } from './edit-access-button.tsx';
import { API_SCOPES, scopeId, type KeyProfile } from './types.ts';

/**
 * A client's active keys with what each may do. `profiles` is null when it could not be read:
 * the access is then shown as unknown, never as "all scopes", and cannot be edited.
 */
export async function ClientKeysTable({
  merchantId,
  keys,
  profiles,
  maxRequestsPerMinute,
  canManage,
  csrfToken,
}: {
  readonly merchantId: string;
  readonly keys: readonly ApiKey[];
  readonly profiles: readonly KeyProfile[] | null;
  readonly maxRequestsPerMinute: number | null;
  /** Holds identity.merchant-api-key.issue: may edit access and revoke. */
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (keys.length === 0) {
    return <EmptyState icon="key" title={t('merchants.keys.empty')} size="compact" />;
  }
  const byKey = new Map((profiles ?? []).map((profile) => [profile.keyId, profile] as const));
  const access = (profile: KeyProfile | undefined) => {
    if (profiles === null) return <span>{t('api-clients.access.unavailable')}</span>;
    const scopes = API_SCOPES.filter((scope) => profile?.scopes.includes(scope));
    return (
      <div className="flex flex-col gap-1">
        <span>
          {profile === undefined || scopes.length === API_SCOPES.length
            ? t('api-clients.access.all-scopes')
            : scopes
                .map((scope) => t(`api-clients.scope.${scopeId(scope)}`))
                .join(t('api-clients.separator'))}
        </span>
        <span className="text-fg-muted">
          {profile?.requestsPerMinute == null
            ? t('api-clients.access.default-limit')
            : t('api-clients.access.per-minute', { count: profile.requestsPerMinute })}
        </span>
      </div>
    );
  };
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('merchants.keys.table-caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 text-start font-medium">
              {t('merchants.keys.label.label')}
            </th>
            <th scope="col" className="px-4 py-3 text-start font-medium">
              {t('api-clients.label.access')}
            </th>
            <th scope="col" className="px-4 py-3 text-start font-medium">
              {t('merchants.keys.label.last-seen')}
            </th>
            <th scope="col" className="px-4 py-3 text-start font-medium">
              {t('merchants.keys.label.expires')}
            </th>
            {canManage ? (
              <th scope="col" className="px-4 py-3 text-end font-medium">
                {t('merchants.label.actions')}
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {keys.map((key) => (
            <tr key={key.keyId} className={CARD_TABLE.row}>
              <td className={`${CARD_TABLE.cell} break-words font-medium`}>{key.label}</td>
              <td className={CARD_TABLE.labelled} data-label={t('api-clients.label.access')}>
                {access(byKey.get(key.keyId))}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('merchants.keys.label.last-seen')}>
                {formatInstant(key.lastSeenAt, locale, zone)}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('merchants.keys.label.expires')}>
                {formatInstant(key.expiresAt, locale, zone)}
              </td>
              {canManage ? (
                <td
                  className={`${CARD_TABLE.labelled} lg:text-end`}
                  data-label={t('merchants.label.actions')}
                >
                  <span className="inline-flex flex-wrap justify-end gap-2">
                    {profiles === null ? null : (
                      <EditAccessButton
                        merchantId={merchantId}
                        keyId={key.keyId}
                        label={key.label}
                        profile={byKey.get(key.keyId) ?? null}
                        maxRequestsPerMinute={maxRequestsPerMinute}
                        csrfToken={csrfToken}
                      />
                    )}
                    <ActionButton
                      label={t('merchants.keys.revoke.action')}
                      path={`identity/admin/merchants/${merchantId}/api-keys/${key.keyId}/revoke`}
                      csrfToken={csrfToken}
                      done={t('merchants.keys.revoke.done', { label: key.label })}
                      confirm={{
                        title: t('merchants.keys.revoke.title', { label: key.label }),
                        body: t('merchants.keys.revoke.body'),
                        action: t('merchants.keys.revoke.confirm'),
                        keep: t('ops.cancel'),
                      }}
                    />
                  </span>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
