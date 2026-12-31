'use client';

import { Badge, Button, Card } from '@mondapac-drive/ui';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { shortId } from '../../shared/short-id.ts';
import { latenessOf, type DelayItem, type EtaWatch } from './model.ts';
import { RescueDialog } from './rescue-dialog.tsx';

export interface DelayStripProps {
  /** Null: the watch could not be read; the rest of the board still works. */
  readonly watch: EtaWatch | null;
  readonly courierNames: Readonly<Record<string, string>>;
  /** `dispatch.job.assign`: without it there is no Rescue button. */
  readonly canAssign: boolean;
  /** `settings.market.view`: without it the settings page is not linked. */
  readonly canOpenSettings: boolean;
  /** The setting is on and the AI capability answers available. */
  readonly aiExplain: boolean;
  readonly csrfToken: string;
}

const LINK =
  'font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus';

/**
 * The deliveries running late or about to (package 96), above the board's queues. The page
 * server reads the watch, so the board's own refresh keeps it current.
 */
export function DelayStrip({
  watch,
  courierNames,
  canAssign,
  canOpenSettings,
  aiExplain,
  csrfToken,
}: DelayStripProps) {
  const t = useTranslations('dispatch-board.delays');
  const temperature = useTranslations('dispatch-board.temperature');
  const format = useFormatter();
  const [rescuing, setRescuing] = useState<string | null>(null);

  const nameOf = (id: string) => courierNames[id] ?? shortId(id);
  const at = (iso: string) => format.dateTime(new Date(iso), { timeStyle: 'short' });
  const dialog = (
    <RescueDialog
      deliveryId={rescuing}
      onClose={() => setRescuing(null)}
      nameOf={nameOf}
      aiExplain={aiExplain}
      csrfToken={csrfToken}
    />
  );

  if (watch === null) {
    return (
      <p role="status" className="text-sm text-fg-muted">
        {t('unavailable')}
      </p>
    );
  }
  if (watch.settings.state === 'off') {
    return (
      <>
        <p className="text-sm text-fg-muted">
          {canOpenSettings ? (
            <Link href="/settings/eta-watch" className={LINK}>
              {t('off-link')}
            </Link>
          ) : (
            t('off')
          )}
        </p>
        {dialog}
      </>
    );
  }

  const row = (item: DelayItem) => {
    const number = shortId(item.deliveryId);
    const lateness = latenessOf(item.lateMinutes);
    const late = item.state === 'late';
    return (
      <li key={item.deliveryId} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3">
        <p
          className={`w-28 shrink-0 font-semibold tabular-nums ${
            late ? 'text-critical' : 'text-attention'
          }`}
        >
          {'minutes' in lateness
            ? t(`lateness.${lateness.key}`, { minutes: lateness.minutes })
            : t(`lateness.${lateness.key}`)}
        </p>
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
          <p className="flex flex-wrap items-center gap-2">
            <Link
              href={`/deliveries/${item.deliveryId}`}
              className={LINK}
              aria-label={t('open-name', { number })}
            >
              #{number}
            </Link>
            <Badge tone={late ? 'critical' : 'attention'}>{t(`state.${item.state}`)}</Badge>
            {item.temperature === 'ambient' ? null : (
              <Badge tone="info">
                {item.coldPriority
                  ? t('cold-priority', { temperature: temperature(item.temperature) })
                  : temperature(item.temperature)}
              </Badge>
            )}
            <span className="text-sm">{t(`phase.${item.phase}`)}</span>
          </p>
          <p className="text-sm text-fg-muted">
            {item.predictedAt === null
              ? t('due', { due: at(item.dueAt) })
              : t('due-expected', { due: at(item.dueAt), expected: at(item.predictedAt) })}{' '}
            {item.courierId === null
              ? t('no-courier')
              : t('courier', { name: nameOf(item.courierId) })}{' '}
            {t('since', { time: at(item.since) })}
          </p>
          {item.notified.recipient || item.notified.merchant ? (
            <p className="flex flex-wrap gap-1">
              {item.notified.recipient ? <Badge tone="neutral">{t('told.recipient')}</Badge> : null}
              {item.notified.merchant ? <Badge tone="neutral">{t('told.merchant')}</Badge> : null}
            </p>
          ) : null}
          {item.shadowRescue === null ? null : (
            <p className="text-sm">
              {t('shadow', {
                name: nameOf(item.shadowRescue.courierId),
                minutes: item.shadowRescue.gainMinutes,
              })}
            </p>
          )}
          {item.lastRescue === null ? null : (
            <p className="text-sm text-fg-muted">
              {t(`moved.${item.lastRescue.method}`, {
                name: nameOf(item.lastRescue.courierId),
                time: at(item.lastRescue.at),
              })}
            </p>
          )}
        </div>
        {canAssign && item.rescuable ? (
          <Button
            variant="secondary"
            aria-label={t('rescue-name', { number })}
            onClick={() => setRescuing(item.deliveryId)}
          >
            {t('rescue')}
          </Button>
        ) : null}
      </li>
    );
  };

  return (
    <section aria-label={t('label')}>
      <Card title={t('title', { late: watch.counts.late, atRisk: watch.counts.atRisk })}>
        <p className="text-sm text-fg-muted">
          {watch.checkedAt === null
            ? t('not-checked')
            : t('checked', { time: at(watch.checkedAt) })}{' '}
          {t(`auto.${watch.settings.autoRescue}`)}
        </p>
        {watch.items.length === 0 ? (
          <p className="mt-2">{t('empty')}</p>
        ) : (
          <ul className="mt-1 flex max-h-80 flex-col divide-y divide-line overflow-y-auto">
            {watch.items.map(row)}
          </ul>
        )}
      </Card>
      {dialog}
    </section>
  );
}
