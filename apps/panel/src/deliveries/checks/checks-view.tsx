import { Badge, Card } from '@mondapac-drive/ui';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../../ops/money.ts';
import { formatInstant } from '../../shared/format.ts';
import type { DeliveryChecksBody } from './types.ts';

/**
 * Package 102: whether the delivery is a return (its type, the merchant's return reference, the
 * delivery it returns and its fee), the other parts of its multi-seller order, the returns booked
 * of it, and the ID checks at the door: the result only, never a birth date. Times in the
 * Market's zone.
 */
export function ChecksView({
  deliveryId,
  body,
  currency,
  zone,
  courierNames,
}: {
  readonly deliveryId: string;
  readonly body: DeliveryChecksBody;
  readonly currency: string;
  readonly zone: string;
  readonly courierNames: ReadonlyMap<string, string>;
}) {
  const t = useTranslations('delivery-checks');
  const locale = useLocale();
  const others = body.orderParts.filter((part) => part.deliveryId !== deliveryId);
  return (
    <Card title={t('title')}>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
        <dt className="text-fg-muted">{t('kind')}</dt>
        <dd>
          <Badge tone={body.kind === 'return' ? 'attention' : 'neutral'}>
            {t(`kinds.${body.kind}`)}
          </Badge>
        </dd>
        {body.return !== undefined ? (
          <>
            <dt className="text-fg-muted">{t('return-type')}</dt>
            <dd>{body.return.type}</dd>
            <dt className="text-fg-muted">{t('return-fee')}</dt>
            <dd>{formatMoney({ amount: String(body.return.fee), currency }, locale)}</dd>
            {body.return.rmaReference !== undefined ? (
              <>
                <dt className="text-fg-muted">{t('rma')}</dt>
                <dd className="break-all">{body.return.rmaReference}</dd>
              </>
            ) : null}
            {body.return.originalDeliveryId !== undefined ? (
              <>
                <dt className="text-fg-muted">{t('original')}</dt>
                <dd>
                  <Link
                    className="text-accent underline"
                    href={`/deliveries/${body.return.originalDeliveryId}`}
                  >
                    {t('open-original')}
                  </Link>
                </dd>
              </>
            ) : null}
          </>
        ) : null}
        {body.orderReference !== undefined ? (
          <>
            <dt className="text-fg-muted">{t('order')}</dt>
            <dd className="break-all">
              {t('order-parts', { reference: body.orderReference, count: body.orderParts.length })}
            </dd>
          </>
        ) : null}
        {body.verification !== undefined ? (
          <>
            <dt className="text-fg-muted">{t('needs')}</dt>
            <dd>
              {body.verification.minimumAge === null
                ? t('needs-id', { categories: body.categories.join(', ') })
                : t('needs-age', {
                    age: body.verification.minimumAge,
                    categories: body.categories.join(', '),
                  })}
            </dd>
          </>
        ) : null}
      </dl>
      {others.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-sm font-semibold">{t('other-parts')}</h3>
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {others.map((part) => (
              <li key={part.deliveryId}>
                <Link className="text-accent underline" href={`/deliveries/${part.deliveryId}`}>
                  {part.number === undefined
                    ? t('part-unnumbered')
                    : t('part', { number: part.number })}
                </Link>{' '}
                <span className="text-fg-muted">{t(`status.${part.status}`)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {body.returns.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-sm font-semibold">{t('returns')}</h3>
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {body.returns.map((id, index) => (
              <li key={id}>
                <Link className="text-accent underline" href={`/deliveries/${id}`}>
                  {t('return-n', { n: index + 1 })}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {body.checks.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-sm font-semibold">{t('checks')}</h3>
          <ul className="mt-1 flex flex-col gap-3 text-sm">
            {body.checks.map((check) => (
              <li key={check.id} className="border-t border-line pt-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={check.outcome === 'passed' ? 'success' : 'critical'}>
                    {t(`outcome.${check.outcome}`)}
                  </Badge>
                  <span>{formatInstant(check.at, locale, zone)}</span>
                  <span className="text-fg-muted">
                    {t('attempt', { attempt: check.attempt })} ·{' '}
                    {courierNames.get(check.courierId) ?? t('courier')}
                  </span>
                </div>
                <p className="mt-1">
                  {t(`method.${check.method}`)}
                  {check.documentType !== null ? ` · ${t(`document.${check.documentType}`)}` : ''}
                  {check.documentLast4 !== null
                    ? ` · ${t('last4', { last4: check.documentLast4 })}`
                    : ''}
                  {check.documentExpiry !== null
                    ? ` · ${t('expiry', { date: check.documentExpiry })}`
                    : ''}
                  {check.ageConfirmed === true ? ` · ${t('age-ok')}` : ''}
                  {check.refusalReason !== null ? ` · ${t(`reason.${check.refusalReason}`)}` : ''}
                </p>
                {check.hasImage ? <p className="mt-1 text-fg-muted">{t('has-image')}</p> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
