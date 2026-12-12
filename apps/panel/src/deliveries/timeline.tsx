import { getLocale, getTranslations } from 'next-intl/server';
import { formatInstant } from '../shared/format.ts';
import { NoteForm } from './detail-commands.tsx';
import type { ActivityEntry } from './types.ts';

/**
 * The delivery's internal timeline, newest first: notes and every admin step (drop-off edits,
 * failures, re-attempts, returns, rebookings, credit requests, proof photo openings), each with
 * who and when. Text is rendered as text, never as markup; a drop-off edit names the fields only.
 */
export async function Timeline({
  deliveryId,
  entries,
  admins,
  canNote,
  csrfToken,
  zone,
}: {
  readonly deliveryId: string;
  readonly entries: readonly ActivityEntry[];
  readonly admins: ReadonlyMap<string, string>;
  readonly canNote: boolean;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = await getTranslations('deliveries.timeline');
  const actions = await getTranslations('deliveries.actions');
  const locale = await getLocale();
  /** A known code in its words; anything else as the text it is. */
  const word = (key: string, raw: string) => (actions.has(key) ? actions(key) : raw);
  const bodyOf = (entry: ActivityEntry): string | null => {
    const body = entry.body;
    if (body === null) return null;
    switch (entry.kind) {
      case 'dropoff-edited':
        return body
          .split(',')
          .map((field) => (t.has(`fields.${field}`) ? t(`fields.${field}`) : field))
          .join(', ');
      case 'marked-failed': {
        const [reason = '', ...rest] = body.split(': ');
        const note = rest.join(': ');
        const words = word(`fail.reasons.${reason}`, reason);
        return note === '' ? words : `${words}: ${note}`;
      }
      case 'reattempt-started':
        return /^[0-9]+$/.test(body) ? t('attempt', { attempt: Number(body) }) : body;
      case 'booked-again':
        return /^[0-9]+$/.test(body) ? t('copy', { delivery: `#${body}` }) : body;
      case 'credit-requested': {
        const [share = '', ...rest] = body.split(': ');
        const note = rest.join(': ');
        const words = word(`credit.shares.${share}`, share);
        return note === '' ? words : `${words}: ${note}`;
      }
      default:
        return body;
    }
  };
  return (
    <div className="flex flex-col gap-4">
      {canNote ? <NoteForm deliveryId={deliveryId} csrfToken={csrfToken} /> : null}
      {entries.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('empty')}</p>
      ) : (
        <ol className="flex flex-col gap-3" aria-label={t('label')}>
          {entries.map((entry) => {
            const body = bodyOf(entry);
            return (
              <li key={entry.id} className="border-s-2 border-line ps-3">
                <p className="text-sm text-fg-muted">
                  {t('who-when', {
                    who: admins.get(entry.authorAccountId) ?? t('an-admin'),
                    when: formatInstant(entry.createdAt, locale, zone),
                  })}
                </p>
                <p className="font-medium">{t(`kind.${entry.kind}`)}</p>
                {body === null ? null : <p className="whitespace-pre-wrap break-words">{body}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
