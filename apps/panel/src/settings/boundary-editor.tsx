'use client';

import { Button, Card } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import type { BaseMap } from '../live-map/base-style.ts';
import { MapCanvas } from '../live-map/map-canvas.tsx';
import type { GeoPoint } from '../ops/types.ts';

// A service area's boundary drawn on the map (package 69 follow-up, owner decision 2026-12-13):
// the boundary narrows what the area's postcodes take, so an address must be in one of the
// postcodes AND inside the boundary. No boundary: the postcodes decide alone. Stored as
// `[lng, lat]` corners; the API checks the shape again (3 to 200 corners, not flat).

/** Most corners a boundary may have (the API's rule). */
export const MAX_CORNERS = 200;

export type Corner = readonly [number, number];

/** Corners as the API sends them, or none. */
export function cornersFrom(value: unknown): readonly Corner[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) =>
    Array.isArray(item) &&
    item.length === 2 &&
    typeof item[0] === 'number' &&
    typeof item[1] === 'number'
      ? [[item[0], item[1]] as const]
      : [],
  );
}

/** A clicked point as a corner, rounded to 6 decimals (about 0.1 m): the stored value stays small. */
export function cornerOf(at: GeoPoint): Corner {
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  return [round(at.lng), round(at.lat)];
}

/** The API value: null for no boundary, undefined while it has 1 or 2 corners (not a shape). */
export function boundaryValue(corners: readonly Corner[]): readonly Corner[] | null | undefined {
  if (corners.length === 0) return null;
  if (corners.length < 3 || corners.length > MAX_CORNERS) return undefined;
  return corners;
}

export interface BoundaryMap {
  readonly baseMap: BaseMap;
  readonly center: GeoPoint;
  readonly zoom: number;
}

export function BoundaryEditor({
  areas,
  value,
  onChange,
  disabled,
  error,
  map,
}: {
  /** The areas of the Market, in the API's order. */
  readonly areas: readonly string[];
  readonly value: Readonly<Record<string, readonly Corner[]>>;
  readonly onChange: (next: Readonly<Record<string, readonly Corner[]>>) => void;
  readonly disabled: boolean;
  readonly error: string | undefined;
  /** Null when this panel has no base map: the boundaries are listed, not drawn. */
  readonly map: BoundaryMap | null;
}) {
  const t = useTranslations('settings.boundary');
  const [editing, setEditing] = useState<string | null>(null);
  const shapes = useMemo(
    () =>
      areas.map((code) => ({
        id: code,
        points: (value[code] ?? []).map(([lng, lat]) => ({ lat, lng })),
        editing: code === editing,
      })),
    [areas, value, editing],
  );
  const fit = useMemo(() => shapes.flatMap((shape) => shape.points), [shapes]);
  const set = (code: string, corners: readonly Corner[]) => onChange({ ...value, [code]: corners });

  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{t('help')}</p>
        {error === undefined ? null : (
          <p role="alert" className="text-sm font-medium text-critical">
            {error}
          </p>
        )}
        {map === null ? (
          <p className="text-sm text-fg-muted">{t('no-map')}</p>
        ) : (
          <MapCanvas
            baseMap={map.baseMap}
            center={map.center}
            zoom={map.zoom}
            label={t('label')}
            couriers={[]}
            deliveries={[]}
            selectedId={null}
            trail={[]}
            areas={shapes}
            {...(fit.length === 0 ? {} : { fit })}
            {...(editing === null || disabled
              ? {}
              : {
                  onMapClick: (at: GeoPoint) => {
                    const corners = value[editing] ?? [];
                    if (corners.length < MAX_CORNERS) set(editing, [...corners, cornerOf(at)]);
                  },
                })}
            sizeClassName="h-[50vh] min-h-72"
          />
        )}
        <p className="sr-only" aria-live="polite">
          {editing === null
            ? ''
            : t('drawing-status', { area: editing, count: (value[editing] ?? []).length })}
        </p>
        <ul className="flex flex-col divide-y divide-line">
          {areas.map((code) => {
            const corners = value[code] ?? [];
            const drawing = editing === code;
            return (
              <li key={code} className="flex flex-wrap items-center gap-2 py-2">
                <span className="me-auto flex flex-col">
                  <span className="font-medium">{code}</span>
                  <span className="text-sm text-fg-muted">
                    {corners.length === 0 ? t('none') : t('corners', { count: corners.length })}
                  </span>
                </span>
                {map === null ? null : (
                  <Button
                    type="button"
                    variant={drawing ? 'primary' : 'secondary'}
                    disabled={disabled}
                    aria-pressed={drawing}
                    onClick={() => setEditing(drawing ? null : code)}
                  >
                    {drawing ? t('done') : t('draw')}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  disabled={disabled || corners.length === 0}
                  onClick={() => set(code, corners.slice(0, -1))}
                >
                  {t('undo')}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={disabled || corners.length === 0}
                  onClick={() => set(code, [])}
                >
                  {t('clear')}
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}
