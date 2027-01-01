import { Badge, Card } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { shortId } from '../shared/short-id.ts';
import { formatInstant } from '../shared/format.ts';
import { PlaceAction } from './place-action.tsx';
import type { PlaceDetailBody } from './types.ts';

function Fact({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)]">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

/**
 * What Drive remembers about one address: how couriers get in, where the pin is and what they
 * wrote. The commands show only with `places.place.manage`.
 */
export function PlaceDetail({
  place,
  canManage,
  csrfToken,
  zone,
  courierNames = {},
}: {
  /** Courier names by account id; an id without one is shown shortened. */
  readonly courierNames?: Readonly<Record<string, string>>;
  readonly place: PlaceDetailBody;
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('places');
  const locale = useLocale();
  const base = `places/admin/places/${place.id}`;
  const missing = <span className="text-fg-muted">{t('not-recorded')}</span>;
  const nameOf = (id: string) => courierNames[id] ?? shortId(id);
  const hasPinData = place.pin !== null || place.sampleCount > 0;
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <div className="flex flex-col gap-4">
        <Card title={t('access.title')}>
          <dl className="flex flex-col gap-3">
            <Fact label={t('label.address')}>
              {place.address}, {place.postcode}
            </Fact>
            <Fact label={t('label.building')}>{place.building ?? missing}</Fact>
            <Fact label={t('label.entrance')}>{place.entrance ?? missing}</Fact>
            <Fact label={t('label.parking')}>{place.parking ?? missing}</Fact>
            <Fact label={t('label.access-code')}>
              <div className="flex flex-col items-start gap-2">
                <span>{place.hasAccessCode ? t('code.saved') : t('code.none')}</span>
                <span className="text-sm text-fg-muted">{t('code.hidden')}</span>
                {canManage && place.hasAccessCode ? (
                  <PlaceAction
                    method="DELETE"
                    path={`${base}/access-code`}
                    label={t('code.remove')}
                    title={t('code.confirm-title')}
                    body={t('code.confirm-body')}
                    done={t('code.removed')}
                    csrfToken={csrfToken}
                  />
                ) : null}
              </div>
            </Fact>
          </dl>
        </Card>
        <Card title={t('notes.title', { count: place.notes.length })}>
          {place.notes.length === 0 ? (
            <p className="text-fg-muted">{t('notes.empty')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {place.notes.map((note) => {
                const written = formatInstant(note.createdAt, locale, zone);
                return (
                  <li
                    key={note.id}
                    className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p
                        className={`whitespace-pre-wrap break-words ${note.hidden ? 'text-fg-muted' : ''}`}
                      >
                        {note.body}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-fg-muted">
                        {t('notes.by', { name: nameOf(note.authorAccountId), when: written })}
                        {note.hidden ? <Badge tone="neutral">{t('notes.hidden')}</Badge> : null}
                      </p>
                    </div>
                    {canManage && !note.hidden ? (
                      <PlaceAction
                        method="POST"
                        path={`${base}/notes/${note.id}/hide`}
                        label={t('notes.hide')}
                        name={t('notes.hide-name', { when: written })}
                        title={t('notes.confirm-title')}
                        body={t('notes.confirm-body')}
                        done={t('notes.done')}
                        csrfToken={csrfToken}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
      <Card title={t('pin.title')}>
        <div className="flex flex-col items-start gap-3">
          {place.pin === null || place.pinSource === null ? (
            <p className="text-fg-muted">{t('pin.booked-point')}</p>
          ) : (
            <>
              <Badge tone={place.pinSource === 'corrected' ? 'info' : 'success'}>
                {t(`pin.source.${place.pinSource}`)}
              </Badge>
              <p className="tabular-nums" dir="ltr">
                {place.pin.lat.toFixed(5)}, {place.pin.lng.toFixed(5)}
              </p>
            </>
          )}
          <p className="text-sm text-fg-muted">{t('pin.samples', { count: place.sampleCount })}</p>
          {place.corrections.length === 0 ? null : (
            <div className="flex w-full flex-col gap-1 border-t border-line pt-3">
              <h3 className="font-medium">{t('pin.corrections')}</h3>
              <ul className="flex flex-col gap-1 text-sm">
                {place.corrections.map((correction) => (
                  <li key={`${correction.authorAccountId}-${correction.at}`}>
                    {t('notes.by', {
                      name: nameOf(correction.authorAccountId),
                      when: formatInstant(correction.at, locale, zone),
                    })}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {canManage && hasPinData ? (
            <PlaceAction
              method="DELETE"
              path={`${base}/pin`}
              label={t('pin.forget')}
              title={t('pin.confirm-title')}
              body={t('pin.confirm-body')}
              done={t('pin.forgotten')}
              csrfToken={csrfToken}
            />
          ) : null}
        </div>
      </Card>
    </div>
  );
}
