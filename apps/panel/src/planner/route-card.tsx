'use client';

import { Badge, Button, Card, Select, type BadgeTone } from '@mondapac-drive/ui';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { ActionButton } from '../ops/action-button.tsx';
import { VEHICLES } from '../ops/types.ts';
import { shortId } from '../shared/short-id.ts';
import {
  clock,
  editable,
  estimateBadge,
  etasOf,
  kilograms,
  kilometres,
  loadPercent,
  loadTone,
  lockPath,
  moveTargets,
  orderedStops,
  type PlannerWindow,
  type RoadMatrixState,
  type Route,
} from './model.ts';
import { ParcelLine, type MoveChoice } from './parcel-line.tsx';

const STATUS_TONE: Readonly<Record<Route['status'], BadgeTone>> = {
  PLANNED: 'neutral',
  RELEASED: 'info',
  IN_PROGRESS: 'attention',
  DONE: 'success',
};
const BAR: Readonly<Record<'ok' | 'attention' | 'critical', string>> = {
  ok: 'bg-accent',
  attention: 'bg-attention-solid',
  critical: 'bg-critical-solid',
};

function LoadBar({
  label,
  used,
  max,
  text,
}: {
  readonly label: string;
  readonly used: number;
  readonly max: number;
  readonly text: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm">{text}</span>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.min(used, max)}
        className="h-2 overflow-hidden rounded-full bg-fg/10"
      >
        <div
          className={`h-full ${BAR[loadTone(used, max)]}`}
          style={{ width: `${loadPercent(used, max)}%` }}
        />
      </div>
    </div>
  );
}

/** One route of a window: vehicle, courier, stops in visit order with ETAs, load and actions. */
export function RouteCard({
  route,
  position,
  window,
  timeZone,
  courierName,
  activeCouriers,
  canPlan,
  dragging,
  busy,
  csrfToken,
  onMove,
  onDrop,
  onDragStart,
  onDragEnd,
  onAssign,
  roadMatrix,
}: {
  readonly route: Route;
  readonly position: number;
  readonly window: PlannerWindow;
  readonly timeZone: string;
  readonly courierName: string | null;
  readonly activeCouriers: readonly { readonly accountId: string; readonly name: string }[];
  readonly canPlan: boolean;
  readonly dragging: string | null;
  readonly busy: boolean;
  readonly csrfToken: string;
  readonly onMove: (deliveryId: string, routeId: string | null) => void;
  readonly onDrop: (routeId: string) => void;
  readonly onDragStart: (deliveryId: string) => void;
  readonly onDragEnd: () => void;
  /** The Market's road matrix state (handoff 83): off shows no estimate badge. */
  readonly roadMatrix?: RoadMatrixState;
  readonly onAssign: (route: Route, courierId: string, vehicle: string) => Promise<boolean>;
}) {
  const t = useTranslations('planner');
  const format = useFormatter();
  const badge = estimateBadge(route, roadMatrix);
  const locale = useLocale();
  const [courierId, setCourierId] = useState(route.courierId ?? '');
  const [vehicle, setVehicle] = useState<string>(route.vehicle);
  const [over, setOver] = useState(false);
  const open = editable(route, window, canPlan);
  const vehicleName = t(`vehicle.${route.vehicle}`);
  const title = t('route.title', { vehicle: vehicleName });
  const late = new Set(route.lateDeliveryIds);
  const stops = orderedStops(route);
  const time = (iso: string | null) => (iso === null ? '-' : clock(iso, locale, timeZone));

  const choicesFor = (serviceArea: string): readonly MoveChoice[] => {
    if (!open) return [];
    const others = moveTargets(window, { serviceArea }, route.id, canPlan).map((target) => ({
      routeId: target.id,
      label: t('move.route', {
        vehicle: t(`vehicle.${target.vehicle}`),
        position: window.routes.indexOf(target) + 1,
      }),
    }));
    return [...others, { routeId: null, label: t('move.unplanned') }];
  };

  return (
    <Card title={`${title} ${position}`}>
      <div
        role="group"
        aria-label={`${title} ${position}`}
        className={`flex flex-col gap-3 rounded-md ${over ? 'outline-2 outline-dashed outline-accent' : ''}`}
        onDragOver={(event) => {
          if (open && dragging !== null) {
            event.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          if (open) onDrop(route.id);
        }}
      >
        <p className="flex flex-wrap items-center gap-2">
          <Badge tone={STATUS_TONE[route.status]}>{t(`status.${route.status}`)}</Badge>
          <Badge tone={courierName === null ? 'attention' : 'success'}>
            {courierName === null
              ? route.courierId === null
                ? t('route.no-courier')
                : t('route.courier', { name: shortId(route.courierId) })
              : t('route.courier', { name: courierName })}
          </Badge>
          {route.pastCutOff || window.pastCutOff ? (
            <Badge tone="neutral">{t('route.locked')}</Badge>
          ) : null}
          {route.locked && route.status === 'PLANNED' ? (
            <Badge tone="info">{t('lock.badge')}</Badge>
          ) : null}
          {route.releasedAt === null ? null : (
            <span className="text-sm text-fg-muted">
              {t('route.released', { time: time(route.releasedAt) })}
            </span>
          )}
        </p>
        <p className="text-sm text-fg-muted">
          {[
            t('route.stops', { count: route.stops.length }),
            t('route.distance', { km: format.number(kilometres(route.distanceMetres)) }),
            t('route.minutes', { minutes: format.number(route.minutes) }),
          ].join(' · ')}
        </p>
        {badge === null ? null : (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={badge.source === 'road' ? 'success' : 'neutral'}>
              {t(`route.estimate.${badge.source}`)}
            </Badge>
            {badge.shadow === null ? null : (
              <span className="text-fg-muted">
                {[
                  t('route.estimate.shadow', {
                    minutes: format.number(badge.shadow.minutes),
                    km: format.number(kilometres(badge.shadow.distanceMetres)),
                  }),
                  ...(badge.shadow.savedMinutes > 0
                    ? [
                        t('route.estimate.saves', {
                          minutes: format.number(badge.shadow.savedMinutes),
                        }),
                      ]
                    : []),
                  ...(badge.shadow.lateDeliveryIds.length > 0
                    ? [
                        t('route.estimate.shadow-late', {
                          count: badge.shadow.lateDeliveryIds.length,
                        }),
                      ]
                    : []),
                ].join(' · ')}
              </span>
            )}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <LoadBar
            label={t('route.weight', {
              used: format.number(kilograms(route.load.weightGrams)),
              max: format.number(kilograms(route.load.maxWeightGrams)),
            })}
            used={route.load.weightGrams}
            max={route.load.maxWeightGrams}
            text={t('route.weight', {
              used: format.number(kilograms(route.load.weightGrams)),
              max: format.number(kilograms(route.load.maxWeightGrams)),
            })}
          />
          <LoadBar
            label={t('route.volume', {
              used: format.number(route.load.volumeLitres),
              max: format.number(route.load.maxVolumeLitres),
            })}
            used={route.load.volumeLitres}
            max={route.load.maxVolumeLitres}
            text={t('route.volume', {
              used: format.number(route.load.volumeLitres),
              max: format.number(route.load.maxVolumeLitres),
            })}
          />
        </div>
        {stops.length === 0 ? (
          <p className="text-fg-muted">{t('route.no-stops')}</p>
        ) : (
          <ol className="flex flex-col gap-2" aria-label={t('route.stops-list')}>
            {stops.map((stop) => {
              const eta = etasOf(route, stop.deliveryId);
              return (
                <ParcelLine
                  key={stop.deliveryId}
                  deliveryId={stop.deliveryId}
                  temperature={stop.temperature}
                  weightGrams={stop.weightGrams}
                  volumeLitres={stop.volumeLitres}
                  detail={[
                    t('route.pickup', { time: time(eta.pickup) }),
                    t('route.dropoff', { time: time(eta.dropoff) }),
                    stop.state === 'OPEN' ? '' : t(`route.state.${stop.state}`),
                  ]
                    .filter((part) => part !== '')
                    .join(' · ')}
                  flag={late.has(stop.deliveryId) ? t('route.late') : undefined}
                  choices={stop.state === 'OPEN' ? choicesFor(route.serviceArea) : []}
                  onMove={(target) => onMove(stop.deliveryId, target)}
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                  busy={busy}
                />
              );
            })}
          </ol>
        )}
        {open ? (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <Select
                label={t('courier.label')}
                placeholder={t('courier.choose')}
                options={activeCouriers.map((row) => ({ value: row.accountId, label: row.name }))}
                value={courierId}
                onChange={(event) => setCourierId(event.target.value)}
              />
              <Select
                label={t('courier.vehicle')}
                options={VEHICLES.map((value) => ({ value, label: t(`vehicle.${value}`) }))}
                value={vehicle}
                onChange={(event) => setVehicle(event.target.value)}
              />
              <Button
                variant="secondary"
                disabled={courierId === '' || busy}
                aria-label={t('courier.name', { vehicle: vehicleName, position })}
                onClick={() => void onAssign(route, courierId, vehicle)}
              >
                {t('courier.button')}
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <ActionButton
                label={route.locked ? t('lock.unlock') : t('lock.lock')}
                name={`${route.locked ? t('lock.unlock') : t('lock.lock')} ${title} ${position}`}
                path={lockPath(route.id)}
                body={{ locked: !route.locked }}
                csrfToken={csrfToken}
                done={route.locked ? t('lock.unlocked') : t('lock.locked')}
                variant="secondary"
                errorScope="planner"
              />
              <ActionButton
                label={t('release.button')}
                name={`${t('release.button')} ${title} ${position}`}
                path={`dispatch/admin/planner/routes/${route.id}/release`}
                csrfToken={csrfToken}
                done={t('release.done')}
                variant="primary"
                errorScope="planner"
                confirm={{
                  title: t('release.title'),
                  body: t('release.body'),
                  action: t('release.action'),
                  keep: t('release.keep'),
                }}
              />
              <ActionButton
                label={t('delete.button')}
                name={`${t('delete.button')} ${title} ${position}`}
                path={`dispatch/admin/planner/routes/${route.id}/delete`}
                csrfToken={csrfToken}
                done={t('delete.done')}
                variant="destructive"
                errorScope="planner"
                confirm={{
                  title: t('delete.title'),
                  body: t('delete.body'),
                  action: t('delete.action'),
                  keep: t('delete.keep'),
                }}
              />
            </div>
          </>
        ) : null}
      </div>
    </Card>
  );
}
