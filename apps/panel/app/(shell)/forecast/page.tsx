import { Button, LoadError, Select } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ForecastAccuracyCard } from '../../../src/forecast/accuracy-card.tsx';
import { ForecastBoard } from '../../../src/forecast/forecast-board.tsx';
import { FORECAST_KEYS, areaOf, forecastPath, type Forecast } from '../../../src/forecast/model.ts';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../src/ops/notice.tsx';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('forecast.title') };
}

/**
 * Demand forecast and shift suggestions (handoff 100): deliveries expected per slot for the next
 * days, the couriers they need against the couriers booked, the gaps (open as shifts for gig
 * couriers while the forecast is on), and how accurate the forecast has been. Reading needs
 * `forecasting.forecast.view`, opening and cancelling shifts `forecasting.open-shift.manage`.
 * `?area=code` shows one service area; without it the areas are added up.
 */
export default async function ForecastPage({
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
  const title = t('forecast.title');
  if (!keys.has(FORECAST_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="forecast" title={title}>
        <NoAccess scope="forecast" />
      </AdminShell>
    );
  }
  const area = areaOf((await searchParams)['area']);
  const read = await serverGet<Forecast>(forecastPath(area));
  if (read.kind === 'signed-out') redirect('/session-ended');
  return (
    <AdminShell session={session} activeId="forecast" title={title}>
      <div className="mb-4 flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="text-fg-muted">{t('forecast.intro')}</p>
      </div>
      {read.kind !== 'ok' ? (
        <LoadError
          message={t(read.kind === 'not-found' ? 'forecast.area-unknown' : 'forecast.load-error')}
          retryLabel={t('load.retry')}
        />
      ) : (
        <NoticeProvider>
          <div className="flex flex-col gap-4">
            {read.body.state === 'off' ? null : (
              <form method="get" action="/forecast" className="flex flex-wrap items-end gap-3">
                <div className="min-w-48">
                  <Select
                    label={t('forecast.area')}
                    name="area"
                    defaultValue={area ?? ''}
                    placeholder={t('forecast.all-areas')}
                    options={read.body.serviceAreaCodes.map((code) => ({
                      value: code,
                      label: code,
                    }))}
                  />
                </div>
                <Button type="submit" variant="secondary">
                  {t('forecast.show')}
                </Button>
              </form>
            )}
            <ForecastBoard
              forecast={read.body}
              canManage={keys.has(FORECAST_KEYS.manage)}
              csrfToken={session.csrfToken}
            />
            <ForecastAccuracyCard keys={keys} area={area} />
          </div>
        </NoticeProvider>
      )}
    </AdminShell>
  );
}
