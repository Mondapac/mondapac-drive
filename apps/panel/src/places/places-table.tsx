import { Badge, CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { shortInstant } from '../shared/format.ts';
import type { PlaceRow } from './types.ts';

/** One row per remembered address; the address opens its page. */
export function PlacesTable({
  places,
  searching,
  zone,
}: {
  readonly places: readonly PlaceRow[];
  readonly searching: boolean;
  readonly zone: string;
}) {
  const t = useTranslations('places');
  const locale = useLocale();
  if (places.length === 0) {
    return (
      <EmptyState
        icon="map-pin"
        title={searching ? t('empty.search-title') : t('empty.title')}
        body={searching ? t('empty.search-body') : t('empty.body')}
      />
    );
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('table-caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 text-start font-medium">
              {t('label.address')}
            </th>
            <th scope="col" className="px-4 py-3 text-start font-medium">
              {t('label.pin')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('label.notes')}
            </th>
            <th scope="col" className="px-4 py-3 text-start font-medium">
              {t('label.access-code')}
            </th>
            <th scope="col" className="px-4 py-3 text-start font-medium">
              {t('label.updated')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {places.map((place) => (
            <tr key={place.id} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                <a
                  className="inline-flex min-h-12 items-center break-words font-semibold text-link underline"
                  href={`/places/${place.id}`}
                >
                  {place.address}
                </a>
                <span className="block break-words text-fg-muted">
                  {[place.building, place.postcode].filter(Boolean).join(', ')}
                </span>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.pin')}>
                {place.pinSource === null ? (
                  <span className="text-fg-muted">{t('pin.none')}</span>
                ) : (
                  <span>
                    <Badge tone={place.pinSource === 'corrected' ? 'info' : 'success'}>
                      {t(`pin.source.${place.pinSource}`)}
                    </Badge>{' '}
                    <span className="text-fg-muted">
                      {t('pin.samples', { count: place.sampleCount })}
                    </span>
                  </span>
                )}
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('label.notes')}
              >
                {place.noteCount}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.access-code')}>
                <span>{place.hasAccessCode ? t('code.saved') : t('code.none')}</span>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.updated')}>
                <span className="tabular-nums">{shortInstant(place.updatedAt, locale, zone)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
