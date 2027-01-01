import { Badge, Card, CARD_TABLE } from '@mondapac-drive/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatInstant, shortInstant } from '../shared/format.ts';
import { DispatchComposer } from './dispatch-composer.tsx';
import type { DeliveryTranscript } from './types.ts';
import { durationParts, hrefOf, RELAY_REASONS } from './view.ts';

/**
 * A delivery's conversation (handoff 90): both chat channels in one timeline, the masked calls,
 * the relay requests and Drive's pool number. No phone number of a person is ever here. Bodies
 * are plain text. `transcript` is null when the read failed. The API audits every read.
 */
export async function TranscriptCard({
  deliveryId,
  transcript,
  zone,
  canWrite,
  canSeeRelays,
  csrfToken,
}: {
  readonly deliveryId: string;
  readonly transcript: DeliveryTranscript | null;
  readonly zone: string;
  readonly canWrite: boolean;
  readonly canSeeRelays: boolean;
  readonly csrfToken: string;
}) {
  const t = await getTranslations('communications');
  const locale = await getLocale();
  if (transcript === null) {
    return (
      <Card title={t('card.title')}>
        <p className="text-sm text-fg-muted">{t('card.unavailable')}</p>
      </Card>
    );
  }
  const { messages, calls, relays, poolNumber } = transcript;
  return (
    <Card title={t('card.title')}>
      <div className="flex flex-col gap-5">
        <p className="text-sm text-fg-muted">
          {poolNumber === null ? (
            t('card.no-pool-number')
          ) : (
            <>
              {t('card.pool-number')} <bdi dir="ltr">{poolNumber}</bdi>.{' '}
              {t(transcript.sessionOpen ? 'card.session-open' : 'card.session-closed')}
            </>
          )}
        </p>

        <section className="flex flex-col gap-3">
          <h3 className="font-semibold">{t('card.messages')}</h3>
          {messages.length === 0 ? (
            <p className="text-sm text-fg-muted">{t('card.no-messages')}</p>
          ) : (
            <ol className="flex flex-col gap-3" aria-label={t('card.messages')}>
              {messages.map((message) => (
                <li key={message.id} className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                    <Badge tone={message.channel === 'dispatch' ? 'info' : 'neutral'}>
                      {t(`channel.${message.channel}`)}
                    </Badge>
                    <span className="font-medium text-fg">{t(`author.${message.author}`)}</span>
                    <span>{t(`via.${message.via}`)}</span>
                    <time dateTime={message.createdAt}>
                      {shortInstant(message.createdAt, locale, zone)}
                    </time>
                    {message.filtered ? <Badge tone="attention">{t('filtered')}</Badge> : null}
                  </div>
                  <p
                    dir="auto"
                    className="whitespace-pre-wrap break-words rounded-md border border-line px-3 py-2 text-sm"
                  >
                    {message.body}
                  </p>
                </li>
              ))}
            </ol>
          )}
          {canWrite ? <DispatchComposer deliveryId={deliveryId} csrfToken={csrfToken} /> : null}
        </section>

        <section className="flex flex-col gap-3">
          <h3 className="font-semibold">{t('calls.title')}</h3>
          {calls.length === 0 ? (
            <p className="text-sm text-fg-muted">{t('calls.empty')}</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className={CARD_TABLE.table}>
                <caption className="sr-only">{t('calls.title')}</caption>
                <thead className={CARD_TABLE.head}>
                  <tr>
                    {(['direction', 'status', 'time', 'duration'] as const).map((column) => (
                      <th key={column} scope="col" className="px-4 py-3 text-start font-medium">
                        {t(`calls.${column}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className={CARD_TABLE.body}>
                  {calls.map((call) => (
                    <tr key={call.id} className={CARD_TABLE.row}>
                      <td className={CARD_TABLE.cell}>{t(`calls.to.${call.direction}`)}</td>
                      <td className={CARD_TABLE.labelled} data-label={t('calls.status')}>
                        {t(`calls.state.${call.status}`)}
                      </td>
                      <td className={CARD_TABLE.labelled} data-label={t('calls.time')}>
                        {shortInstant(call.requestedAt, locale, zone)}
                      </td>
                      <td
                        className={`${CARD_TABLE.labelled} tabular-nums`}
                        data-label={t('calls.duration')}
                      >
                        {call.durationSeconds === null
                          ? '-'
                          : t('calls.length', durationParts(call.durationSeconds))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {relays.length === 0 ? null : (
          <section className="flex flex-col gap-3">
            <h3 className="font-semibold">{t('relays.title')}</h3>
            <ul className="flex flex-col gap-2 text-sm">
              {relays.map((relay) => (
                <li key={relay.id} className="flex flex-wrap items-center gap-2">
                  <Badge tone={relay.status === 'open' ? 'attention' : 'neutral'}>
                    {t(`relays.status.${relay.status}`)}
                  </Badge>
                  <span>
                    {RELAY_REASONS.includes(relay.reason)
                      ? t(`relays.reason.${relay.reason}`)
                      : relay.reason}
                  </span>
                  <span className="text-fg-muted">
                    {formatInstant(relay.createdAt, locale, zone)}
                  </span>
                  {relay.note === null ? null : (
                    <span className="w-full text-fg-muted">
                      {t('note-line', { note: relay.note })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {canSeeRelays ? (
              <a
                className="inline-flex min-h-12 items-center self-start font-medium text-link underline"
                href={hrefOf('relays')}
              >
                {t('relays.all')}
              </a>
            ) : null}
          </section>
        )}
      </div>
    </Card>
  );
}
