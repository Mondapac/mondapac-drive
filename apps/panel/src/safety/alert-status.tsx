import { Badge, type BadgeTone } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import type { AdminAlert, AlertStatus } from './types.ts';

const TONE: Readonly<Record<AlertStatus, BadgeTone>> = {
  checking: 'attention',
  open: 'critical',
  acknowledged: 'info',
  resolved: 'success',
  cancelled: 'neutral',
};

/** The kind (an emergency in red), and "Shadow" when nobody was asked or told. */
export function KindBadge({ alert }: { readonly alert: Pick<AdminAlert, 'kind' | 'shadow'> }) {
  const t = useTranslations('safety');
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={alert.kind === 'emergency' ? 'critical' : 'attention'}>
        {t(`kind.${alert.kind}`)}
      </Badge>
      {alert.shadow ? <Badge tone="neutral">{t('shadow')}</Badge> : null}
    </span>
  );
}

export function StatusBadge({ status }: { readonly status: AlertStatus }) {
  const t = useTranslations('safety');
  return <Badge tone={TONE[status]}>{t(`status.${status}`)}</Badge>;
}
