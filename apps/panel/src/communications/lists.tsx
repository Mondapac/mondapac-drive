import { Badge, CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { UUID } from '../ops/types.ts';
import { shortInstant } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { NoteDialog } from './note-dialog.tsx';
import type { MessageReport, RelayRequest } from './types.ts';
import { RELAY_REASONS } from './view.ts';

const TABLE = 'relative overflow-x-auto rounded-lg border border-line bg-surface';
const HEAD = 'px-4 py-3 text-start font-medium';

/** A link to the delivery: only a UUID may become part of an address. */
function DeliveryLink({ id, label }: { readonly id: string; readonly label: string }) {
  return UUID.test(id) ? (
    <a
      className="inline-flex min-h-12 items-center font-medium text-link underline"
      href={`/deliveries/${id.toLowerCase()}`}
    >
      {label}
    </a>
  ) : (
    <span>{label}</span>
  );
}

export async function ReportsTable({
  reports,
  done,
  csrfToken,
}: {
  readonly reports: readonly MessageReport[];
  readonly done: boolean;
  readonly csrfToken: string;
}) {
  const t = await getTranslations('communications');
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (reports.length === 0) {
    const state = done ? 'resolved' : 'open';
    return (
      <EmptyState
        icon="check"
        title={t(`reports.empty.${state}.title`)}
        body={t(`reports.empty.${state}.body`)}
        size="compact"
      />
    );
  }
  return (
    <div className={TABLE}>
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('tabs.reports')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className={HEAD}>
              {t('reports.message')}
            </th>
            <th scope="col" className={HEAD}>
              {t('reports.why')}
            </th>
            <th scope="col" className={HEAD}>
              {t('reports.when')}
            </th>
            <th scope="col" className={HEAD}>
              {t('delivery')}
            </th>
            <th scope="col" className={HEAD}>
              {done ? t('reports.outcome') : <span className="sr-only">{t('actions')}</span>}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {reports.map((report) => (
            <tr key={report.id} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                <p dir="auto" className="max-w-[32rem] whitespace-pre-wrap break-words">
                  {report.body}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                  <Badge tone="neutral">{t(`channel.${report.channel}`)}</Badge>
                  {t('reports.written-by', { author: t(`author.${report.author}`) })}
                </div>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('reports.why')}>
                <span className="break-words">{report.reason}</span>
                <span className="block text-fg-muted">
                  {t('reports.by', { who: t(`author.${report.reportedBy}`) })}
                </span>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('reports.when')}>
                {shortInstant(report.createdAt, locale, zone)}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('delivery')}>
                <DeliveryLink
                  id={report.deliveryId}
                  label={t('delivery-link', { id: shortId(report.deliveryId) })}
                />
              </td>
              <td
                className={CARD_TABLE.labelled}
                data-label={done ? t('reports.outcome') : t('actions')}
              >
                {done ? (
                  <span>
                    {shortInstant(report.resolvedAt, locale, zone)}
                    {report.note === null ? null : (
                      <span className="block text-fg-muted">{report.note}</span>
                    )}
                  </span>
                ) : (
                  <NoteDialog
                    kind="resolve"
                    id={report.id}
                    name={t('resolve.name', { id: shortId(report.id) })}
                    csrfToken={csrfToken}
                  />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export async function RelaysTable({
  relays,
  done,
  csrfToken,
}: {
  readonly relays: readonly RelayRequest[];
  readonly done: boolean;
  readonly csrfToken: string;
}) {
  const t = await getTranslations('communications');
  const locale = await getLocale();
  const zone = await getTimeZone();
  if (relays.length === 0) {
    const state = done ? 'closed' : 'open';
    return (
      <EmptyState
        icon="check"
        title={t(`relays.empty.${state}.title`)}
        body={t(`relays.empty.${state}.body`)}
        size="compact"
      />
    );
  }
  return (
    <div className={TABLE}>
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('tabs.relays')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className={HEAD}>
              {t('relays.why')}
            </th>
            <th scope="col" className={HEAD}>
              {t('relays.asked')}
            </th>
            <th scope="col" className={HEAD}>
              {t('delivery')}
            </th>
            <th scope="col" className={HEAD}>
              {done ? t('relays.outcome') : <span className="sr-only">{t('actions')}</span>}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {relays.map((relay) => (
            <tr key={relay.id} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                {RELAY_REASONS.includes(relay.reason)
                  ? t(`relays.reason.${relay.reason}`)
                  : relay.reason}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('relays.asked')}>
                {shortInstant(relay.createdAt, locale, zone)}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('delivery')}>
                <DeliveryLink
                  id={relay.deliveryId}
                  label={t('delivery-link', { id: shortId(relay.deliveryId) })}
                />
              </td>
              <td
                className={CARD_TABLE.labelled}
                data-label={done ? t('relays.outcome') : t('actions')}
              >
                {done ? (
                  <span>
                    {shortInstant(relay.closedAt, locale, zone)}
                    {relay.note === null ? null : (
                      <span className="block text-fg-muted">{relay.note}</span>
                    )}
                  </span>
                ) : (
                  <NoteDialog
                    kind="close"
                    id={relay.id}
                    name={t('close.name', { id: shortId(relay.id) })}
                    csrfToken={csrfToken}
                  />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
