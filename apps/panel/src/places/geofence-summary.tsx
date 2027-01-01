import { Badge, Card } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import type { GeofenceSummary } from './types.ts';

export const SUMMARY_DAYS = 7;

/** How automatic arrival has done lately, so an admin can judge before switching it on. */
export function GeofenceSummaryView({
  summary,
}: {
  /** Null: the read failed or the session may not see it. */
  readonly summary: GeofenceSummary | null;
}) {
  const t = useTranslations('places.summary');
  const title = t('title', { days: SUMMARY_DAYS });
  if (summary === null) {
    return (
      <Card title={title}>
        <p className="text-sm text-fg-muted">{t('unavailable')}</p>
      </Card>
    );
  }
  const seconds = (value: number | null) =>
    value === null ? t('no-figure') : t('seconds', { seconds: Math.round(value) });
  const figures = [
    ['detected', String(summary.detected)],
    ['with-manual', String(summary.withManual)],
    ['median', seconds(summary.medianGapSeconds)],
    ['p90', seconds(summary.p90GapSeconds)],
    ['applied', String(summary.autoApplied)],
    ['undone', String(summary.undone)],
  ] as const;
  return (
    <Card title={title}>
      <div className="flex flex-col gap-4">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={summary.mode === 'on' ? 'success' : 'neutral'}>
            {t(`mode.${summary.mode}`)}
          </Badge>
          <span className="text-fg-muted">
            {summary.detected === 0 ? t('nothing') : t('advice')}
          </span>
        </p>
        <dl className="grid grid-cols-2 gap-4 md:grid-cols-3">
          {figures.map(([id, value]) => (
            <div key={id} className="flex flex-col gap-1">
              <dt className="text-sm text-fg-muted">{t(`figure.${id}`)}</dt>
              <dd className="text-xl font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  );
}
