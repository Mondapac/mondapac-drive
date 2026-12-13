import { Badge, CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { shortInstant } from '../shared/format.ts';
import { numberFormat } from '../shared/intl.ts';
import { shortId } from '../shared/short-id.ts';
import type { VehicleListItem } from './types.ts';

/** How soon a document expiry shows as a warning. */
const SOON_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The Market's vehicles: type and plate, the courier (linking to their profile), capacity, cold
 * box, whether in use, and the earliest expiry of the vehicle's documents.
 */
export async function VehiclesTable({
  vehicles,
  couriers,
  firstPage,
  now,
}: {
  readonly vehicles: readonly VehicleListItem[];
  /** Courier names by identity account id; a missing name shows the fleet short id. */
  readonly couriers: ReadonlyMap<string, string>;
  readonly firstPage: boolean;
  readonly now: Date;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  const number = numberFormat(locale, {});
  if (vehicles.length === 0) {
    return firstPage ? (
      <EmptyState icon="truck" title={t('vehicles.empty.title')} body={t('vehicles.empty.body')} />
    ) : (
      <p className="text-fg-muted">{t('fleet.empty.page')}</p>
    );
  }
  const typeName = (type: string) =>
    t.has(`fleet.vehicle-type.${type}`) ? t(`fleet.vehicle-type.${type}`) : type;
  const boxName = (box: string) =>
    t.has(`fleet.cold-box.${box}`) ? t(`fleet.cold-box.${box}`) : box;
  const label = {
    vehicle: t('fleet.vehicles.vehicle'),
    courier: t('vehicles.courier'),
    capacity: t('fleet.vehicles.capacity'),
    box: t('fleet.vehicles.cold-box'),
    state: t('fleet.vehicles.state'),
    expires: t('vehicles.expires'),
  };
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('vehicles.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            {Object.values(label).map((text) => (
              <th key={text} scope="col" className="px-4 py-3 font-medium">
                {text}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {vehicles.map((vehicle) => {
            const expiresMs =
              vehicle.documentsExpireAt === null
                ? null
                : new Date(vehicle.documentsExpireAt).getTime() - now.getTime();
            return (
              <tr key={vehicle.vehicleId} className={CARD_TABLE.row}>
                <td className={CARD_TABLE.cell}>
                  <div className="font-medium">{typeName(vehicle.type)}</div>
                  <div className="text-sm text-fg-muted">
                    {vehicle.plate ?? t('fleet.vehicles.no-plate')}
                  </div>
                </td>
                <td className={CARD_TABLE.labelled} data-label={label.courier}>
                  <a
                    className="inline-flex min-h-12 items-center break-words font-medium text-link underline"
                    href={`/couriers/${vehicle.courierId}`}
                  >
                    {couriers.get(vehicle.accountId) ??
                      t('fleet.courier-ref', { id: shortId(vehicle.courierId) })}
                  </a>
                  <div className="text-sm text-fg-muted">
                    {t(`fleet.status.${vehicle.courierStatus}`)} · {vehicle.serviceArea}
                  </div>
                </td>
                <td className={CARD_TABLE.labelled} data-label={label.capacity}>
                  <span className="tabular-nums">
                    {t('fleet.vehicles.capacity-value', {
                      grams: number.format(vehicle.maxWeightGrams),
                      litres: number.format(vehicle.maxVolumeLitres),
                    })}
                  </span>
                </td>
                <td className={CARD_TABLE.labelled} data-label={label.box}>
                  {boxName(vehicle.coldBox)}
                </td>
                <td className={CARD_TABLE.labelled} data-label={label.state}>
                  <Badge tone={vehicle.active ? 'success' : 'neutral'}>
                    {t(vehicle.active ? 'fleet.vehicles.active' : 'fleet.vehicles.inactive')}
                  </Badge>
                </td>
                <td className={CARD_TABLE.labelled} data-label={label.expires}>
                  {vehicle.documentsExpireAt === null ? (
                    <span className="text-fg-muted">{t('vehicles.no-expiry')}</span>
                  ) : (
                    <>
                      <span className="tabular-nums">
                        {shortInstant(vehicle.documentsExpireAt, locale, timeZone)}
                      </span>{' '}
                      {expiresMs !== null && expiresMs <= 0 ? (
                        <Badge tone="critical">{t('fleet.expiring.expired')}</Badge>
                      ) : expiresMs !== null && expiresMs <= SOON_MS ? (
                        <Badge tone="attention">{t('vehicles.soon')}</Badge>
                      ) : null}
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
