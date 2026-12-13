'use client';

import { Button, Select } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { addDays } from './model.ts';

/**
 * The day and service area of the plan, as a plain GET form: the page reads `?date=&area=` on the
 * server, so the choice survives a reload and can be shared. The previous and next day are links.
 */
export function DayPicker({
  date,
  area,
  serviceAreas,
}: {
  readonly date: string;
  readonly area: string;
  readonly serviceAreas: readonly string[];
}) {
  const t = useTranslations('planner.day');
  const id = useId();
  const link = (day: string) =>
    `/planner?date=${day}${area === '' ? '' : `&area=${encodeURIComponent(area)}`}`;
  return (
    <form
      method="get"
      action="/planner"
      aria-label={t('form')}
      className="flex flex-wrap items-end gap-3"
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-medium text-fg">
          {t('date')}
        </label>
        <input
          id={id}
          name="date"
          type="date"
          required
          defaultValue={date}
          className="h-(--mp-size-control) rounded-md border border-line-input bg-surface px-3 text-fg"
        />
      </div>
      <Select
        label={t('area')}
        name="area"
        defaultValue={area}
        placeholder={t('all-areas')}
        options={serviceAreas.map((code) => ({ value: code, label: code }))}
      />
      <Button type="submit" variant="secondary">
        {t('show')}
      </Button>
      <span className="flex gap-3 pb-3 text-sm">
        <a className="font-medium text-link underline" href={link(addDays(date, -1))}>
          {t('previous')}
        </a>
        <a className="font-medium text-link underline" href={link(addDays(date, 1))}>
          {t('next')}
        </a>
      </span>
    </form>
  );
}
