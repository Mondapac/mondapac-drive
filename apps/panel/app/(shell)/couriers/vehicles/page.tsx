import { BackLink, Button, LoadError, Select } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { COURIER_KEYS } from '../../../../src/couriers/types.ts';
import { namesFor } from '../../../../src/deliveries/names.ts';
import type { VehicleListPage } from '../../../../src/fleet/types.ts';
import {
  COLD_CHOICES,
  VEHICLE_STATES,
  VEHICLE_TYPE_CODES,
  parseVehicleFilter,
  vehiclesApiQuery,
  vehiclesHref,
} from '../../../../src/fleet/vehicle-filter.ts';
import { VehiclesTable } from '../../../../src/fleet/vehicles-table.tsx';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';

const PAGE = 50;
const LINK = 'inline-flex min-h-12 items-center font-medium text-link underline';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('vehicles.title') };
}

/** Every vehicle of the Market with its courier (owner's mockup). Needs `fleet.courier.view`. */
export default async function VehiclesPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  const title = t('vehicles.title');
  if (!keys.has(COURIER_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="vehicles" />
      </AdminShell>
    );
  }
  const filter = parseVehicleFilter(await searchParams);
  const [result, names] = await Promise.all([
    serverGet<VehicleListPage>(`fleet/admin/vehicles${vehiclesApiQuery(filter, PAGE)}`),
    namesFor(keys),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  const typeName = (type: string) =>
    t.has(`fleet.vehicle-type.${type}`) ? t(`fleet.vehicle-type.${type}`) : type;
  return (
    <AdminShell session={session} activeId="vehicles" title={title}>
      <BackLink href="/couriers" label={t('shift-plans.back')} />
      <div className="mb-4 mt-2 flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="text-fg-muted">{t('vehicles.intro')}</p>
      </div>
      <form
        method="get"
        action="/couriers/vehicles"
        className="mb-4 flex flex-wrap items-end gap-3"
        aria-label={t('vehicles.filter.label')}
      >
        <div className="min-w-40">
          <Select
            name="type"
            label={t('vehicles.filter.type')}
            placeholder={t('vehicles.filter.any')}
            defaultValue={filter.type ?? ''}
            options={VEHICLE_TYPE_CODES.map((code) => ({ value: code, label: typeName(code) }))}
          />
        </div>
        <div className="min-w-40">
          <Select
            name="state"
            label={t('vehicles.filter.state')}
            placeholder={t('vehicles.filter.any')}
            defaultValue={filter.state ?? ''}
            options={VEHICLE_STATES.map((state) => ({
              value: state,
              label: t(`vehicles.filter.${state}`),
            }))}
          />
        </div>
        <div className="min-w-40">
          <Select
            name="cold"
            label={t('vehicles.filter.cold')}
            placeholder={t('vehicles.filter.any')}
            defaultValue={filter.cold ?? ''}
            options={COLD_CHOICES.map((choice) => ({
              value: choice,
              label: t(`vehicles.filter.cold-${choice}`),
            }))}
          />
        </div>
        <Button type="submit" variant="secondary">
          {t('roster.filter.apply')}
        </Button>
      </form>
      {result.kind === 'ok' ? (
        <>
          <VehiclesTable
            vehicles={result.body.items}
            couriers={names.couriers}
            firstPage={filter.after === null}
            now={new Date()}
          />
          <p className="mt-4 flex gap-4">
            {filter.after === null ? null : (
              <a className={LINK} href={vehiclesHref({ ...filter, after: null })}>
                {t('fleet.first-page')}
              </a>
            )}
            {result.body.next === null ? null : (
              <a className={LINK} href={vehiclesHref({ ...filter, after: result.body.next })}>
                {t('fleet.next-page')}
              </a>
            )}
          </p>
        </>
      ) : (
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      )}
    </AdminShell>
  );
}
