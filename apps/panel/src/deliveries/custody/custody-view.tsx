import { Badge, Card, CARD_TABLE, type BadgeTone } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatInstant } from '../../shared/format.ts';
import { shortId } from '../../shared/short-id.ts';
import { OverrideButton } from './override-button.tsx';
import {
  SCAN_STAGES,
  type CustodyBody,
  type CustodyEntry,
  type CustodyGuard,
  type CustodyStep,
  type ScanStage,
} from './types.ts';

export interface CustodyNames {
  readonly courier: ReadonlyMap<string, string>;
  readonly admin: ReadonlyMap<string, string>;
  readonly merchant: ReadonlyMap<string, string>;
}

/** The marker on the chain's rail; the step's words always say the same thing. */
const MARK: Readonly<Record<CustodyStep, string>> = {
  labelled: 'bg-line-input',
  scanned: 'bg-success-fg',
  wrong_parcel: 'bg-critical-solid',
  override: 'bg-attention-fg',
  handed_to_courier: 'bg-accent',
  handed_to_recipient: 'bg-accent',
  returned_to_sender: 'bg-accent',
};

function stageBadge(mode: string, guard: CustodyGuard): { tone: BadgeTone; key: string } {
  if (guard.state === 'blocked') return { tone: 'critical', key: 'blocked' };
  if (mode === 'off') return { tone: 'neutral', key: 'off' };
  return { tone: 'success', key: 'clear' };
}

/**
 * Package 93: who held each parcel. The scan rule and guard of each stage (with the
 * dispatcher's override where one is blocked), the parcels and the custody log, oldest first.
 * Times are in the Market's zone, as on the rest of the delivery page.
 */
export function CustodyView({
  deliveryId,
  custody,
  names,
  zone,
  canOverride,
  csrfToken,
}: {
  readonly deliveryId: string;
  readonly custody: CustodyBody;
  readonly names: CustodyNames;
  readonly zone: string;
  readonly canOverride: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('custody');
  const { policy, guards, parcels, entries } = custody;

  const stage = (id: ScanStage) => {
    const guard = guards[id];
    const badge = stageBadge(policy[id], guard);
    return (
      <li key={id} className="flex flex-col items-start gap-2 rounded-md border border-line p-4">
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{t(`stage.${id}`)}</h3>
          <Badge tone={badge.tone}>{t(`guard.${badge.key}`)}</Badge>
        </div>
        <p className="text-sm text-fg-muted">{t(`mode.${policy[id]}`)}</p>
        {guard.state === 'blocked' ? (
          <>
            <p className="text-sm">
              {t(guard.code === 'parcel.wrong-parcel' ? 'why.wrong-parcel' : 'why.scan-required')}
            </p>
            {guard.missing.length === 0 ? null : (
              <p className="text-sm">
                {t('missing')}{' '}
                <span className="break-all font-mono" dir="ltr">
                  {guard.missing.join(', ')}
                </span>
              </p>
            )}
            {canOverride ? (
              <OverrideButton deliveryId={deliveryId} stage={id} csrfToken={csrfToken} />
            ) : (
              <p className="text-sm text-fg-muted">{t('override.no-permission')}</p>
            )}
          </>
        ) : null}
      </li>
    );
  };

  return (
    <Card title={t('title')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">
          {t(policy.allowManualEntry ? 'manual-on' : 'manual-off')}
        </p>
        <a
          className="inline-flex min-h-12 items-center rounded-md border border-line px-4 font-medium text-link hover:bg-muted"
          href={`/api/delivery/admin/deliveries/${deliveryId}/labels.pdf`}
          download={`labels-${shortId(deliveryId)}.pdf`}
        >
          {t('labels')}
        </a>
      </div>
      <ul className="grid gap-3 md:grid-cols-2">{SCAN_STAGES.map(stage)}</ul>
      {parcels.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('no-parcels')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className={CARD_TABLE.table}>
            <caption className="sr-only">{t('parcels-caption')}</caption>
            <thead className={CARD_TABLE.head}>
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  {t('parcel')}
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  {t('code')}
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  {t('source')}
                </th>
              </tr>
            </thead>
            <tbody className={CARD_TABLE.body}>
              {parcels.map((parcel) => (
                <tr key={parcel.seq} className={CARD_TABLE.row}>
                  <td className={`${CARD_TABLE.cell} font-medium`}>{parcel.seq}</td>
                  <td className={CARD_TABLE.labelled} data-label={t('code')}>
                    <span className="break-all font-mono" dir="ltr">
                      {parcel.code}
                    </span>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('source')}>
                    {t(`from.${parcel.source}`)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-col gap-3">
        <h3 className="font-semibold">{t('log')}</h3>
        {entries.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('log-empty')}</p>
        ) : (
          <ol aria-label={t('log')} className="ms-1.5 border-s border-line">
            {entries.map((entry) => (
              <Entry key={entry.id} entry={entry} names={names} zone={zone} />
            ))}
          </ol>
        )}
      </div>
    </Card>
  );
}

function Entry({
  entry,
  names,
  zone,
}: {
  readonly entry: CustodyEntry;
  readonly names: CustodyNames;
  readonly zone: string;
}) {
  const t = useTranslations('custody');
  const locale = useLocale();
  const { actor, point } = entry;
  const who =
    actor.kind === 'system'
      ? t('actor.system')
      : t(`actor.${actor.kind}`, { name: names[actor.kind].get(actor.id) ?? shortId(actor.id) });
  const lifecycle = entry.step !== 'labelled' && entry.step !== 'override' && entry.code === null;
  return (
    <li className="relative flex flex-col gap-0.5 pb-4 ps-5 last:pb-0">
      <span
        aria-hidden="true"
        className={`absolute -start-[5px] top-1.5 size-2.5 rounded-full ${MARK[entry.step]}`}
      />
      <p className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-medium">
          {t(`step.${entry.step}`)}
          {entry.stage === null ? null : (
            <span className="font-normal text-fg-muted">
              {' '}
              ({t(`stage.${entry.stage}`).toLocaleLowerCase(locale)})
            </span>
          )}
        </span>
        <time dateTime={entry.at} className="text-sm text-fg-muted">
          {formatInstant(entry.at, locale, zone)}
        </time>
      </p>
      {entry.code !== null ? (
        <p className="text-sm">
          {entry.parcelSeq === null ? null : <>{t('parcel-n', { n: entry.parcelSeq })} </>}
          <span className="break-all font-mono" dir="ltr">
            {entry.code}
          </span>
        </p>
      ) : lifecycle ? (
        <p className="text-sm">{t('all-parcels')}</p>
      ) : null}
      {entry.method === null ? null : (
        <p className="text-sm break-words">
          {entry.method === 'camera'
            ? t('method.camera')
            : t('method.manual', { reason: entry.reason ?? '-' })}
        </p>
      )}
      {entry.method === null && entry.reason !== null ? (
        <p className="text-sm break-words">{t('reason', { reason: entry.reason })}</p>
      ) : null}
      <p className="text-sm text-fg-muted">
        {who}
        {', '}
        {point === null ? (
          t('no-location')
        ) : (
          <span className="tabular-nums" dir="ltr">
            {point.lat.toFixed(5)}, {point.lng.toFixed(5)}
          </span>
        )}
        {entry.attempt > 1 ? `, ${t('attempt', { n: entry.attempt })}` : null}
      </p>
    </li>
  );
}
