import { CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getLocale, getTranslations, getTimeZone } from 'next-intl/server';
import { ActionButton } from '../ops/action-button.tsx';
import { rowName } from '../ops/row-name.ts';
import { shortInstant } from '../shared/format.ts';
import { StatusBadge } from './badges.tsx';
import { percentText } from './rate.ts';
import type { CodeSummary } from './types.ts';

/** Verification codes: who each is for, its state and expiry, and revoke while it is open. */
export async function CodesTable({
  codes,
  canRevoke,
  csrfToken,
}: {
  readonly codes: readonly CodeSummary[];
  readonly canRevoke: boolean;
  readonly csrfToken: string;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  if (codes.length === 0) {
    return (
      <EmptyState
        icon="key"
        title={t('agents.codes.empty.title')}
        body={t('agents.codes.empty.body')}
      />
    );
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('agents.codes.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('agents.label.bound-to')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('agents.label.status')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('agents.label.issued')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('agents.label.expires')}
            </th>
            {canRevoke ? (
              <th scope="col" className="px-4 py-3 font-medium">
                <span className="sr-only">{t('agents.label.actions')}</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {codes.map((code) => (
            <tr key={code.codeId} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                <span className="break-all font-medium">{code.contactHint}</span>
                <div className="text-xs text-fg-muted">
                  {code.rateBps === null
                    ? t('agents.codes.default-rate')
                    : t('agents.codes.rate', { rate: percentText(code.rateBps) })}
                </div>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('agents.label.status')}>
                <StatusBadge kind="code" status={code.status} />
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('agents.label.issued')}>
                {shortInstant(code.issuedAt, locale, timeZone)}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('agents.label.expires')}>
                {shortInstant(code.expiresAt, locale, timeZone)}
              </td>
              {canRevoke ? (
                <td className={CARD_TABLE.labelled} data-label={t('agents.label.actions')}>
                  {code.status === 'issued' ? (
                    <ActionButton
                      label={t('agents.codes.revoke.button')}
                      name={rowName(t, t('agents.codes.revoke.button'), code.contactHint)}
                      path={`agents/admin/codes/${code.codeId}/revoke`}
                      csrfToken={csrfToken}
                      done={t('agents.codes.revoke.done')}
                      confirm={{
                        title: t('agents.codes.revoke.title'),
                        body: t('agents.codes.revoke.body', { contact: code.contactHint }),
                        action: t('agents.codes.revoke.button'),
                        keep: t('agents.keep'),
                      }}
                      errorScope="agents"
                    />
                  ) : null}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
