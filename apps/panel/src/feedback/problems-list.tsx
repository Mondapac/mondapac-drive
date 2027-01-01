import { Badge, EmptyState } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatInstant } from '../shared/format.ts';
import { FeedbackAction } from './action.tsx';
import { CourierLink, DeliveryLink, useCodeLabel, type Names } from './parts.tsx';
import { ITEM, LIST } from './ratings-list.tsx';
import type { Problem } from './types.ts';

export function ProblemBody({
  problem,
  courierNames,
  zone,
  showDelivery = true,
}: {
  readonly problem: Problem;
  readonly courierNames: Names;
  readonly zone: string;
  readonly showDelivery?: boolean;
}) {
  const t = useTranslations('feedback');
  const locale = useLocale();
  const typeLabel = useCodeLabel('problem-type');
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{typeLabel(problem.type)}</span>
        <Badge tone={problem.status === 'open' ? 'attention' : 'neutral'}>
          {t(`problem-status.${problem.status}`)}
        </Badge>
      </div>
      {problem.comment === null ? null : (
        <p dir="auto" className="max-w-prose whitespace-pre-line break-words">
          {problem.comment}
        </p>
      )}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted">
        <span>{formatInstant(problem.createdAt, locale, zone)}</span>
        {problem.courierId === null ? null : (
          <span>
            {t('courier')} <CourierLink id={problem.courierId} names={courierNames} />
          </span>
        )}
        {showDelivery ? <DeliveryLink id={problem.deliveryId} /> : null}
      </p>
      {problem.closeNote === null ? null : (
        <p className="text-sm text-fg-muted">{t('closed-note', { note: problem.closeNote })}</p>
      )}
    </div>
  );
}

export function ProblemsList({
  problems,
  courierNames,
  canManage,
  csrfToken,
  zone,
}: {
  readonly problems: readonly Problem[];
  readonly courierNames: Names;
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('feedback');
  const locale = useLocale();
  const typeLabel = useCodeLabel('problem-type');
  if (problems.length === 0) {
    return (
      <EmptyState icon="inbox" title={t('empty.problems.title')} body={t('empty.problems.body')} />
    );
  }
  return (
    <ul className={LIST}>
      {problems.map((problem) => (
        <li key={problem.id} className={ITEM}>
          <ProblemBody problem={problem} courierNames={courierNames} zone={zone} />
          {canManage && problem.status === 'open' ? (
            <div className="shrink-0">
              <FeedbackAction
                path={`feedback/admin/problems/${problem.id}/close`}
                label={t('close-problem.label')}
                name={t('close-problem.name', {
                  type: typeLabel(problem.type),
                  when: formatInstant(problem.createdAt, locale, zone),
                })}
                title={t('close-problem.title')}
                explain={t('close-problem.body')}
                done={t('close-problem.done')}
                csrfToken={csrfToken}
              />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
