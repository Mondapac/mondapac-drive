import { Badge, EmptyState, type BadgeTone } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatInstant } from '../shared/format.ts';
import { FeedbackAction } from './action.tsx';
import { DeliveryLink } from './parts.tsx';
import { ITEM, LIST } from './ratings-list.tsx';
import type { RequestStatus, WindowRequest } from './types.ts';

const TONE: Readonly<Record<RequestStatus, BadgeTone>> = {
  sent: 'attention',
  done: 'success',
  declined: 'neutral',
};

export function RequestBody({
  request,
  zone,
  showDelivery = true,
}: {
  readonly request: WindowRequest;
  readonly zone: string;
  readonly showDelivery?: boolean;
}) {
  const t = useTranslations('feedback');
  const locale = useLocale();
  const at = (iso: string) => formatInstant(iso, locale, zone);
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{t(`request-kind.${request.kind}`)}</span>
        <Badge tone={TONE[request.status]}>{t(`request-status.${request.status}`)}</Badge>
      </div>
      <p>{t('window', { start: at(request.windowStart), end: at(request.windowEnd) })}</p>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted">
        <span>{t('asked', { when: at(request.createdAt) })}</span>
        {showDelivery ? <DeliveryLink id={request.deliveryId} /> : null}
      </p>
    </div>
  );
}

export function RequestsList({
  requests,
  canManage,
  csrfToken,
  zone,
}: {
  readonly requests: readonly WindowRequest[];
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('feedback');
  const locale = useLocale();
  if (requests.length === 0) {
    return (
      <EmptyState icon="inbox" title={t('empty.requests.title')} body={t('empty.requests.body')} />
    );
  }
  return (
    <ul className={LIST}>
      {requests.map((request) => (
        <li key={request.id} className={ITEM}>
          <RequestBody request={request} zone={zone} />
          {canManage && request.status === 'sent' ? (
            <div className="flex shrink-0 flex-wrap gap-2">
              {(['done', 'declined'] as const).map((outcome) => (
                <FeedbackAction
                  key={outcome}
                  path={`feedback/admin/requests/${request.id}/close`}
                  body={{ outcome }}
                  label={t(`outcome.${outcome}.label`)}
                  name={t(`outcome.${outcome}.name`, {
                    when: formatInstant(request.windowStart, locale, zone),
                  })}
                  title={t(`outcome.${outcome}.title`)}
                  explain={t(`outcome.${outcome}.body`)}
                  done={t(`outcome.${outcome}.done`)}
                  csrfToken={csrfToken}
                />
              ))}
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
