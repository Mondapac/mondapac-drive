'use client';

import { Badge, Button, CARD_TABLE, EmptyState, Select, type BadgeTone } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { callApi } from '../api/client.ts';
import { ageParts, type RowTag } from './presence.ts';
import { SequenceDialog } from './sequence-dialog.tsx';
import { FORCE_OFFLINE_REASONS, MESSAGE_MAX_LENGTH } from './types.ts';

/** One roster row as the page server hands it over: names resolved, ages in whole seconds. */
export interface RosterRow {
  readonly id: string;
  readonly name: string;
  readonly tag: RowTag;
  readonly employment: 'employee' | 'contractor';
  readonly coldChain: boolean;
  readonly vehicles: number;
  readonly area: string;
  /** Seconds since the last ping; null when unknown (no ping, or the column is hidden). */
  readonly pingAge: number | null;
  /** Seconds since the courier last became idle; null when they are not idle. */
  readonly idleFor: number | null;
  readonly toReview: number;
}

const TAG_TONE: Readonly<Record<RowTag, BadgeTone>> = {
  idle: 'success',
  busy: 'info',
  paused: 'attention',
  offline: 'neutral',
  applicant: 'info',
  suspended: 'attention',
  offboarded: 'neutral',
};

/** "12 min", "3 h": the age's own unit, in the panel's words. */
export function useAge() {
  const t = useTranslations('roster.age');
  return (seconds: number | null): string => {
    if (seconds === null) return t('unknown');
    const { unit, value } = ageParts(seconds);
    return t(unit, { value });
  };
}

export interface RosterCan {
  readonly message: boolean;
  readonly forceOffline: boolean;
}

/**
 * The roster: one row per courier with their tag, terms, area and ages, tick boxes for the bulk
 * actions the session may take (message, force offline), and a link to each profile. Without a
 * key for a bulk action its button is absent; the API checks the key again on every call.
 */
export function RosterTable({
  rows,
  csrfToken,
  can,
  showPing,
  emptyBody,
}: {
  readonly rows: readonly RosterRow[];
  readonly csrfToken: string;
  readonly can: RosterCan;
  readonly showPing: boolean;
  readonly emptyBody: string;
}) {
  const t = useTranslations();
  const age = useAge();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<'message' | 'offline' | null>(null);
  const bulk = can.message || can.forceOffline;
  const selected = rows.filter((row) => ticked.has(row.id));

  if (rows.length === 0) {
    return <EmptyState icon="users" title={t('roster.empty.title')} body={emptyBody} />;
  }
  const toggle = (id: string) =>
    setTicked((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allTicked = selected.length === rows.length;

  return (
    <div className="flex flex-col gap-3">
      {bulk ? (
        <div
          className="flex min-h-12 flex-wrap items-center gap-3"
          role="group"
          aria-label={t('roster.bulk.label')}
        >
          <p aria-live="polite" className="text-sm text-fg-muted">
            {t('roster.bulk.selected', { count: selected.length })}
          </p>
          {can.message ? (
            <Button
              variant="secondary"
              disabled={selected.length === 0}
              onClick={() => setDialog('message')}
            >
              {t('roster.bulk.message')}
            </Button>
          ) : null}
          {can.forceOffline ? (
            <Button
              variant="secondary"
              disabled={selected.length === 0}
              onClick={() => setDialog('offline')}
            >
              {t('roster.bulk.offline')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{t('roster.table-caption')}</caption>
          <thead className={CARD_TABLE.head}>
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">
                {bulk ? (
                  <label className="flex min-h-12 items-center gap-3">
                    <input
                      type="checkbox"
                      className="size-5"
                      checked={allTicked}
                      onChange={() =>
                        setTicked(allTicked ? new Set() : new Set(rows.map((row) => row.id)))
                      }
                    />
                    <span>{t('roster.label.courier')}</span>
                    <span className="sr-only">{t('roster.bulk.all')}</span>
                  </label>
                ) : (
                  t('roster.label.courier')
                )}
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                {t('roster.label.status')}
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                {t('roster.label.employment')}
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                {t('roster.label.vehicles')}
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                {t('roster.label.area')}
              </th>
              {showPing ? (
                <th scope="col" className="px-4 py-3 font-medium">
                  {t('roster.label.ping')}
                </th>
              ) : null}
              <th scope="col" className="px-4 py-3 font-medium">
                {t('roster.label.idle')}
              </th>
            </tr>
          </thead>
          <tbody className={CARD_TABLE.body}>
            {rows.map((row) => (
              <tr key={row.id} className={CARD_TABLE.row}>
                <td className={CARD_TABLE.cell}>
                  <div className="flex items-center gap-1">
                    {bulk ? (
                      <label className="flex min-h-12 min-w-12 items-center justify-center">
                        <input
                          type="checkbox"
                          className="size-5"
                          checked={ticked.has(row.id)}
                          onChange={() => toggle(row.id)}
                          aria-label={t('roster.bulk.select', { name: row.name })}
                        />
                      </label>
                    ) : null}
                    <div className="min-w-0">
                      <a
                        className="inline-flex min-h-12 items-center break-words font-medium text-link underline"
                        href={`/couriers/${row.id}`}
                      >
                        {row.name}
                      </a>
                      {row.toReview > 0 ? (
                        <div className="text-xs text-fg-muted">
                          {t('roster.to-review', { count: row.toReview })}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </td>
                <td className={CARD_TABLE.corner}>
                  <Badge tone={TAG_TONE[row.tag]}>{t(`roster.tag.${row.tag}`)}</Badge>
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('roster.label.employment')}>
                  {t(`roster.employment.${row.employment}`)}
                </td>
                <td
                  className={`${CARD_TABLE.labelled} tabular-nums`}
                  data-label={t('roster.label.vehicles')}
                >
                  <span>
                    {row.vehicles}
                    {row.coldChain ? (
                      <span className="text-xs text-fg-muted"> {t('roster.cold-box')}</span>
                    ) : null}
                  </span>
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('roster.label.area')}>
                  <span className="break-words">{row.area}</span>
                </td>
                {showPing ? (
                  <td
                    className={`${CARD_TABLE.labelled} tabular-nums`}
                    data-label={t('roster.label.ping')}
                  >
                    {row.tag === 'offline' || row.tag === 'applicant' ? '-' : age(row.pingAge)}
                  </td>
                ) : null}
                <td
                  className={`${CARD_TABLE.labelled} tabular-nums`}
                  data-label={t('roster.label.idle')}
                >
                  {row.idleFor === null ? '-' : age(row.idleFor)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dialog === 'message' ? (
        <BulkMessage rows={selected} csrfToken={csrfToken} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'offline' ? (
        <BulkOffline rows={selected} csrfToken={csrfToken} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}

function BulkMessage({
  rows,
  csrfToken,
  onClose,
}: {
  readonly rows: readonly RosterRow[];
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations();
  const [text, setText] = useState('');
  const id = useId();
  return (
    <SequenceDialog
      open
      formId={`bulk-message-${id}`}
      onClose={onClose}
      title={t('roster.message.title', { count: rows.length })}
      intro={t('roster.message.intro')}
      action={t('roster.message.action')}
      doneLabel={t('roster.message.sent')}
      skippedLabel={t('roster.message.skipped')}
      items={rows.map((row) => ({ key: row.id, label: row.name }))}
      valid={() =>
        text.trim() === '' || text.trim().length > MESSAGE_MAX_LENGTH
          ? t('courier-profile.message.invalid', { max: MESSAGE_MAX_LENGTH })
          : null
      }
      call={(item) =>
        callApi(
          'POST',
          `fleet/admin/couriers/${item.key}/messages`,
          { text: text.trim() },
          csrfToken,
        )
      }
      fields={<MessageField id={id} text={text} onChange={setText} />}
    />
  );
}

/** The labelled message box of every message dialog (a native textarea, 1..500 characters). */
export function MessageField({
  id,
  text,
  onChange,
}: {
  readonly id: string;
  readonly text: string;
  readonly onChange: (next: string) => void;
}) {
  const t = useTranslations('courier-profile.message');
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-text`} className="text-sm font-medium text-fg">
        {t('label')}
      </label>
      <textarea
        id={`${id}-text`}
        rows={4}
        maxLength={MESSAGE_MAX_LENGTH}
        value={text}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={`${id}-help`}
        className="w-full rounded-md border border-line-input bg-surface px-3 py-2 text-fg"
      />
      <p id={`${id}-help`} className="text-sm text-fg-muted">
        {t('help', { used: text.length, max: MESSAGE_MAX_LENGTH })}
      </p>
    </div>
  );
}

function BulkOffline({
  rows,
  csrfToken,
  onClose,
}: {
  readonly rows: readonly RosterRow[];
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations();
  const [reason, setReason] = useState('');
  const id = useId();
  return (
    <SequenceDialog
      open
      formId={`bulk-offline-${id}`}
      onClose={onClose}
      title={t('roster.offline.title', { count: rows.length })}
      intro={t('roster.offline.intro')}
      action={t('roster.offline.action')}
      doneLabel={t('roster.offline.done')}
      skippedLabel={t('roster.offline.skipped')}
      items={rows.map((row) => ({ key: row.id, label: row.name }))}
      valid={() => (reason === '' ? t('courier-profile.offline.reason-required') : null)}
      call={(item) =>
        callApi('POST', `fleet/admin/couriers/${item.key}/force-offline`, { reason }, csrfToken)
      }
      fields={
        <Select
          label={t('courier-profile.offline.reason')}
          placeholder={t('courier-profile.offline.choose')}
          value={reason}
          options={FORCE_OFFLINE_REASONS.map((value) => ({
            value,
            label: t(`courier-profile.offline.reasons.${value}`),
          }))}
          onChange={(event) => setReason(event.target.value)}
        />
      }
    />
  );
}
