import { Badge, EmptyState } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatInstant } from '../shared/format.ts';
import { FeedbackAction } from './action.tsx';
import { CourierLink, DeliveryLink, Stars, useCodeLabel, type Names } from './parts.tsx';
import type { Rating } from './types.ts';

export const LIST = 'divide-y divide-line rounded-lg border border-line bg-surface';
export const ITEM = 'flex flex-col gap-3 p-4 md:flex-row md:items-start md:justify-between';

/** One rating: the stars first, then who said it, what they said and about whom. */
export function RatingBody({
  rating,
  courierNames,
  zone,
  showDelivery = true,
}: {
  readonly rating: Rating;
  readonly courierNames: Names;
  readonly zone: string;
  readonly showDelivery?: boolean;
}) {
  const t = useTranslations('feedback');
  const locale = useLocale();
  const tagLabel = useCodeLabel('tag');
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Stars score={rating.score} />
        <span className="text-sm text-fg-muted">{t(`from.${rating.target}`)}</span>
        {rating.reviewStatus === 'none' ? null : (
          <Badge tone={rating.reviewStatus === 'open' ? 'attention' : 'neutral'}>
            {t(`review.${rating.reviewStatus}`)}
          </Badge>
        )}
      </div>
      {rating.tags.length === 0 ? null : (
        <ul className="flex flex-wrap gap-2" aria-label={t('tags')}>
          {rating.tags.map((tag) => (
            <li key={tag}>
              <Badge tone="neutral">{tagLabel(tag)}</Badge>
            </li>
          ))}
        </ul>
      )}
      {rating.comment === null ? null : (
        <p dir="auto" className="max-w-prose whitespace-pre-line break-words">
          {rating.comment}
        </p>
      )}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted">
        <span>{formatInstant(rating.createdAt, locale, zone)}</span>
        {rating.courierId === null ? null : (
          <span>
            {t('courier')} <CourierLink id={rating.courierId} names={courierNames} />
          </span>
        )}
        {rating.sellerName === null ? null : (
          <span>
            {t('seller')} {rating.sellerName}
          </span>
        )}
        {showDelivery ? <DeliveryLink id={rating.deliveryId} /> : null}
      </p>
      {rating.reviewNote === null ? null : (
        <p className="text-sm text-fg-muted">{t('closed-note', { note: rating.reviewNote })}</p>
      )}
    </div>
  );
}

export function RatingsList({
  ratings,
  empty,
  courierNames,
  canManage,
  csrfToken,
  zone,
}: {
  readonly ratings: readonly Rating[];
  /** Which words an empty list says. */
  readonly empty: 'review' | 'ratings';
  readonly courierNames: Names;
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('feedback');
  const locale = useLocale();
  if (ratings.length === 0) {
    return (
      <EmptyState icon="inbox" title={t(`empty.${empty}.title`)} body={t(`empty.${empty}.body`)} />
    );
  }
  return (
    <ul className={LIST}>
      {ratings.map((rating) => (
        <li key={rating.id} className={ITEM}>
          <RatingBody rating={rating} courierNames={courierNames} zone={zone} />
          {canManage && rating.reviewStatus === 'open' ? (
            <div className="shrink-0">
              <FeedbackAction
                path={`feedback/admin/ratings/${rating.id}/close-review`}
                label={t('close-review.label')}
                name={t('close-review.name', {
                  when: formatInstant(rating.createdAt, locale, zone),
                })}
                title={t('close-review.title')}
                explain={t('close-review.body')}
                done={t('close-review.done')}
                csrfToken={csrfToken}
              />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
