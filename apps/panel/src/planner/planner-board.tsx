'use client';

import { Badge, Banner, Button, Card, Select } from '@mondapac-drive/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';
import { VEHICLES } from '../ops/types.ts';
import { shortInstant } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import {
  clock,
  moveTargets,
  windowCounts,
  type PlannerDay,
  type PlannerWindow,
  type Route,
} from './model.ts';
import { ParcelLine, type MoveChoice } from './parcel-line.tsx';
import { PlannerMap, type PlannerMapConfig } from './planner-map.tsx';
import { RouteCard } from './route-card.tsx';

export interface PlannerBoardProps {
  readonly day: PlannerDay;
  /** The service area the page filters to; empty for all. */
  readonly area: string;
  readonly courierNames: Readonly<Record<string, string>>;
  readonly activeCouriers: readonly { readonly accountId: string; readonly name: string }[];
  readonly can: { readonly plan: boolean };
  readonly csrfToken: string;
  /** The base map and centre, or null when the session or the Market has none. */
  readonly map?: PlannerMapConfig | null;
}

/**
 * The delivery planner (handoff 65): one section per delivery window with its unplanned
 * deliveries and routes. Planning (auto-plan, new route, move, courier, release, delete) needs
 * `dispatch.route.plan` and a window before its cut-off; the API checks both again.
 */
export function PlannerBoard({
  day,
  area,
  courierNames,
  activeCouriers,
  can,
  csrfToken,
  map = null,
}: PlannerBoardProps) {
  const t = useTranslations('planner');
  const root = useTranslations();
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const notify = useNotice();
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [vehicles, setVehicles] = useState<Readonly<Record<number, string>>>({});
  // A ref as well as state: a second click must not start a second request before a render.
  const inFlight = useRef(false);

  /** One command: the outcome goes to the live notice, and the page is read again. */
  async function run<T>(
    path: string,
    body: Record<string, unknown>,
    done: (result: T) => { text: string; tone?: 'success' | 'critical' },
  ): Promise<boolean> {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    const result = await callApi<T>('POST', path, body, csrfToken);
    inFlight.current = false;
    setBusy(false);
    if (!result.ok) {
      notify({ tone: 'critical', text: messageFor(root, result.failure.code, 'planner') });
      router.refresh();
      return false;
    }
    const outcome = done(result.body);
    notify({ tone: outcome.tone ?? 'success', text: outcome.text });
    router.refresh();
    return true;
  }

  const move = (deliveryId: string, routeId: string | null) => {
    const number = shortId(deliveryId);
    setDragging(null);
    return run('dispatch/admin/planner/move', { deliveryId, routeId }, () => ({
      text: routeId === null ? t('move.done-unplanned', { number }) : t('move.done', { number }),
    }));
  };

  const autoPlan = (window: PlannerWindow) =>
    run<{ routes: readonly Route[]; unplaced: readonly string[]; kept?: number }>(
      'dispatch/admin/planner/auto-plan',
      { date: day.date, windowIndex: window.index, serviceArea: area },
      (answer) => {
        const kept = answer.kept ?? 0;
        const done = [
          t('auto.done', { routes: answer.routes.length }),
          ...(kept === 0 ? [] : [t('auto.kept', { count: kept })]),
        ].join(' ');
        return answer.unplaced.length === 0
          ? { text: done }
          : {
              tone: 'critical',
              text: `${done} ${t('auto.unplaced', { count: answer.unplaced.length })}`,
            };
      },
    );

  const newRoute = (window: PlannerWindow) =>
    run(
      'dispatch/admin/planner/routes',
      {
        date: day.date,
        windowIndex: window.index,
        serviceArea: area,
        vehicle: vehicles[window.index] ?? 'car',
      },
      () => ({ text: t('new-route.done') }),
    );

  const assign = (route: Route, courierId: string, vehicle: string) =>
    run(`dispatch/admin/planner/routes/${route.id}/courier`, { courierId, vehicle }, () => ({
      text: t('courier.done'),
    }));

  const windowTitle = (window: PlannerWindow) =>
    t('window.heading', {
      start: clock(window.start, locale, day.timeZone),
      end: clock(window.end, locale, day.timeZone),
    });

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-prose text-fg-muted">{t('intro')}</p>
      <p className="text-sm text-fg-muted">{t('zone', { zone: day.timeZone })}</p>
      {day.truncated ? <Banner tone="attention">{t('truncated')}</Banner> : null}
      {day.windows.length === 0 ? (
        <Banner tone="info">{t('window.none')}</Banner>
      ) : (
        day.windows.map((window) => {
          const counts = windowCounts(window, day.rules);
          const planning = can.plan && !window.pastCutOff;
          const name = windowTitle(window);
          const targetsFor = (serviceArea: string): readonly MoveChoice[] =>
            moveTargets(window, { serviceArea }, null, can.plan).map((route) => ({
              routeId: route.id,
              label: t('move.route', {
                vehicle: t(`vehicle.${route.vehicle}`),
                position: window.routes.indexOf(route) + 1,
              }),
            }));
          return (
            <section
              key={window.index}
              aria-labelledby={`window-${window.index}`}
              className="flex flex-col gap-3 rounded-lg border border-line bg-surface/50 p-4"
            >
              <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <h2 id={`window-${window.index}`} className="text-xl font-semibold">
                  {name}
                </h2>
                <Badge tone={window.pastCutOff ? 'critical' : 'success'}>
                  {window.pastCutOff ? t('window.past-cut-off') : t('window.open')}
                </Badge>
                <span className="text-sm text-fg-muted">
                  {t('window.cut-off', {
                    time: shortInstant(window.cutOffAt, locale, day.timeZone),
                  })}
                </span>
              </header>
              <ul className="flex flex-wrap gap-2 text-sm" aria-label={name}>
                {(
                  [
                    ['booked', counts.booked],
                    ['planned', counts.planned],
                    ['unplanned', counts.unplanned],
                  ] as const
                ).map(([key, count]) => (
                  <li key={key}>
                    <Badge tone="neutral">{t(`count.${key}`, { count })}</Badge>
                  </li>
                ))}
                <li>
                  <Badge tone="neutral">{t('count.routes', { count: counts.routes })}</Badge>
                </li>
                <li>
                  <Badge tone="neutral">
                    {t('count.capacity', { count: format.number(counts.capacity) })}
                  </Badge>
                </li>
              </ul>
              {planning ? (
                <div className="flex flex-wrap items-end gap-2">
                  <Button
                    variant="primary"
                    disabled={busy || area === ''}
                    aria-label={t('auto.name', { window: name })}
                    onClick={() => void autoPlan(window)}
                  >
                    {t('auto.button')}
                  </Button>
                  <Select
                    label={t('new-route.vehicle')}
                    options={VEHICLES.map((value) => ({ value, label: t(`vehicle.${value}`) }))}
                    value={vehicles[window.index] ?? 'car'}
                    onChange={(event) =>
                      setVehicles((current) => ({ ...current, [window.index]: event.target.value }))
                    }
                  />
                  <Button
                    variant="secondary"
                    disabled={busy || area === ''}
                    aria-label={t('new-route.name', { window: name })}
                    onClick={() => void newRoute(window)}
                  >
                    {t('new-route.button')}
                  </Button>
                  {area === '' ? (
                    <span className="text-sm text-fg-muted">{t('auto.need-area')}</span>
                  ) : null}
                </div>
              ) : null}
              <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
                <Card title={t('unplanned.title', { count: window.unplanned.length })}>
                  <div
                    className="flex min-h-16 flex-col gap-2"
                    onDragOver={(event) => {
                      if (planning && dragging !== null) event.preventDefault();
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const id = dragging ?? event.dataTransfer.getData('text/plain');
                      const onRoute = window.routes.some((route) =>
                        route.stops.some((stop) => stop.deliveryId === id),
                      );
                      if (planning && id !== '' && onRoute) void move(id, null);
                      setDragging(null);
                    }}
                  >
                    {window.unplanned.length === 0 ? (
                      <p className="text-fg-muted">{t('unplanned.empty')}</p>
                    ) : (
                      <ul
                        className="flex flex-col gap-2"
                        aria-label={t('unplanned.list', { window: name })}
                      >
                        {window.unplanned.map((parcel) => (
                          <ParcelLine
                            key={parcel.deliveryId}
                            deliveryId={parcel.deliveryId}
                            temperature={parcel.temperature}
                            weightGrams={parcel.weightGrams}
                            volumeLitres={parcel.volumeLitres}
                            detail={t('parcel.area', { area: parcel.serviceArea })}
                            choices={planning ? targetsFor(parcel.serviceArea) : []}
                            onMove={(target) =>
                              void (target === null ? null : move(parcel.deliveryId, target))
                            }
                            onDragStart={setDragging}
                            onDragEnd={() => setDragging(null)}
                            busy={busy}
                          />
                        ))}
                      </ul>
                    )}
                    {planning && window.unplanned.length > 0 && window.routes.length === 0 ? (
                      <p className="text-sm text-fg-muted">{t('unplanned.none-routes')}</p>
                    ) : null}
                  </div>
                </Card>
                <div
                  className="grid gap-4 xl:grid-cols-2"
                  role="group"
                  aria-label={t('route.list', { window: name })}
                >
                  {window.routes.length === 0 ? (
                    <p className="text-fg-muted">{t('route.none')}</p>
                  ) : (
                    window.routes.map((route, index) => (
                      <RouteCard
                        key={route.id}
                        route={route}
                        roadMatrix={day.rules.roadMatrix}
                        position={index + 1}
                        window={window}
                        timeZone={day.timeZone}
                        courierName={
                          route.courierId === null ? null : (courierNames[route.courierId] ?? null)
                        }
                        activeCouriers={activeCouriers}
                        canPlan={can.plan}
                        dragging={dragging}
                        busy={busy}
                        csrfToken={csrfToken}
                        onMove={(deliveryId, target) => void move(deliveryId, target)}
                        onDrop={(routeId) => {
                          if (dragging !== null) void move(dragging, routeId);
                        }}
                        onDragStart={setDragging}
                        onDragEnd={() => setDragging(null)}
                        onAssign={assign}
                      />
                    ))
                  )}
                </div>
              </div>
              {map === null ||
              (window.routes.length === 0 && window.unplanned.length === 0) ? null : (
                <PlannerMap window={window} name={name} map={map} />
              )}
            </section>
          );
        })
      )}
      {day.outsideWindows.length > 0 ? (
        <Banner tone="attention">
          <strong>{t('outside.title', { count: day.outsideWindows.length })}</strong>{' '}
          {t('outside.body')}{' '}
          {day.outsideWindows.map((parcel) => `#${shortId(parcel.deliveryId)}`).join(', ')}
        </Banner>
      ) : null}
    </div>
  );
}
