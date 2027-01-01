import { Card } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../ops/money.ts';
import { ProblemBody } from './problems-list.tsx';
import { RatingBody } from './ratings-list.tsx';
import { RequestBody } from './requests-list.tsx';
import type { Names } from './parts.tsx';
import type { DeliveryFeedback } from './types.ts';

function Part({ title, children }: { readonly title: string; readonly children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0">
      <h3 className="font-medium">{title}</h3>
      {children}
    </section>
  );
}

/** What the recipient and the courier said about one delivery; commands stay on /feedback. */
export function DeliveryFeedbackView({
  feedback,
  courierNames,
  zone,
}: {
  /** Null: the read failed. */
  readonly feedback: DeliveryFeedback | null;
  readonly courierNames: Names;
  readonly zone: string;
}) {
  const t = useTranslations('feedback.card');
  const locale = useLocale();
  if (feedback === null) {
    return (
      <Card title={t('title')}>
        <p className="text-sm text-fg-muted">{t('unavailable')}</p>
      </Card>
    );
  }
  const { preference, ratings, problems, requests, tips } = feedback;
  const wished =
    preference !== null &&
    (preference.dropPreference !== null ||
      preference.instructions !== null ||
      preference.safePlace !== null);
  const nothing = !wished && ratings.length + problems.length + requests.length + tips.length === 0;
  return (
    <Card title={t('title')}>
      {nothing ? (
        <p className="text-sm text-fg-muted">{t('nothing')}</p>
      ) : (
        <div className="flex flex-col divide-y divide-line">
          {wished ? (
            <Part title={t('wishes')}>
              {preference.dropPreference === null ? null : (
                <p>{t(`drop.${preference.dropPreference}`)}</p>
              )}
              {preference.instructions === null ? null : (
                <p dir="auto" className="whitespace-pre-line break-words">
                  <span className="text-fg-muted">{t('instructions')} </span>
                  {preference.instructions}
                </p>
              )}
              {preference.safePlace === null ? null : (
                <p dir="auto" className="break-words">
                  <span className="text-fg-muted">{t('safe-place')} </span>
                  {preference.safePlace}
                </p>
              )}
            </Part>
          ) : null}
          {ratings.length === 0 ? null : (
            <Part title={t('ratings')}>
              {ratings.map((rating) => (
                <RatingBody
                  key={rating.id}
                  rating={rating}
                  courierNames={courierNames}
                  zone={zone}
                  showDelivery={false}
                />
              ))}
              {ratings.some((rating) => rating.reviewStatus === 'open') ? (
                <a className="font-medium text-link underline" href="/feedback">
                  {t('to-review')}
                </a>
              ) : null}
            </Part>
          )}
          {problems.length === 0 ? null : (
            <Part title={t('problems')}>
              {problems.map((problem) => (
                <ProblemBody
                  key={problem.id}
                  problem={problem}
                  courierNames={courierNames}
                  zone={zone}
                  showDelivery={false}
                />
              ))}
            </Part>
          )}
          {requests.length === 0 ? null : (
            <Part title={t('requests')}>
              {requests.map((request) => (
                <RequestBody key={request.id} request={request} zone={zone} showDelivery={false} />
              ))}
            </Part>
          )}
          {tips.length === 0 ? null : (
            <Part title={t('tips')}>
              {tips.map((tip) => (
                <p key={tip.id}>
                  {t(`tip.${tip.status}`, {
                    amount: formatMoney(
                      { amount: String(tip.amount), currency: tip.currency },
                      locale,
                    ),
                  })}
                </p>
              ))}
            </Part>
          )}
        </div>
      )}
    </Card>
  );
}
