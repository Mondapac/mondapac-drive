'use client';

import { Badge } from '@mondapac-drive/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { shortId } from '../shared/short-id.ts';
import { kilograms, type Temperature } from './model.ts';

export interface MoveChoice {
  /** The route id, or null for "back to unplanned". */
  readonly routeId: string | null;
  readonly label: string;
}

/** One delivery of the planner, in the unplanned list or on a route; draggable when it may move. */
export function ParcelLine({
  deliveryId,
  temperature,
  weightGrams,
  volumeLitres,
  detail,
  choices,
  onMove,
  onDragStart,
  onDragEnd,
  busy,
  flag,
}: {
  readonly deliveryId: string;
  readonly temperature: Temperature;
  readonly weightGrams: number;
  readonly volumeLitres: number;
  /** A line under the title, such as the ETAs. */
  readonly detail: string;
  /** Where the delivery may go; empty when it may not move. */
  readonly choices: readonly MoveChoice[];
  readonly onMove: (routeId: string | null) => void;
  readonly onDragStart: (deliveryId: string) => void;
  readonly onDragEnd: () => void;
  readonly busy: boolean;
  readonly flag?: string | undefined;
}) {
  const t = useTranslations('planner');
  const format = useFormatter();
  const number = shortId(deliveryId);
  const movable = choices.length > 0;
  return (
    <li
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line bg-surface p-2 ${
        movable ? 'cursor-grab active:cursor-grabbing' : ''
      }`}
      draggable={movable}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', deliveryId);
        event.dataTransfer.effectAllowed = 'move';
        onDragStart(deliveryId);
      }}
      onDragEnd={onDragEnd}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">#{number}</span>
          {temperature === 'ambient' ? null : (
            <Badge tone="info">{t(`temperature.${temperature}`)}</Badge>
          )}
          {flag === undefined ? null : <Badge tone="attention">{flag}</Badge>}
        </span>
        <span className="text-sm text-fg-muted">
          {[
            t('parcel.weight', { kg: format.number(kilograms(weightGrams)) }),
            t('parcel.volume', { litres: format.number(volumeLitres) }),
            detail,
          ]
            .filter((part) => part !== '')
            .join(' · ')}
        </span>
      </span>
      {movable ? (
        <select
          aria-label={t('move.label', { number })}
          className="h-10 max-w-48 rounded-md border border-line-input bg-surface px-2 text-sm"
          value=""
          disabled={busy}
          onChange={(event) => {
            const value = event.target.value;
            if (value === '') return;
            onMove(value === 'unplanned' ? null : value);
          }}
        >
          <option value="">{t('move.placeholder')}</option>
          {choices.map((choice) => (
            <option key={choice.routeId ?? 'unplanned'} value={choice.routeId ?? 'unplanned'}>
              {choice.label}
            </option>
          ))}
        </select>
      ) : null}
    </li>
  );
}
