'use client';

import { Button, Card, CheckboxRow, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';

// The operating hours of the Market (package 69): one opening per weekday, closed dates, or
// "always open" (no hours: the file's default). The API checks the rules again (open before
// close, each date once).

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
type Weekday = (typeof WEEKDAYS)[number];

interface DayState {
  readonly closed: boolean;
  readonly open: string;
  readonly close: string;
}

export interface HoursState {
  readonly alwaysOpen: boolean;
  readonly week: Readonly<Record<Weekday, DayState>>;
  readonly closedDates: readonly { readonly date: string; readonly label: string }[];
}

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const DEFAULT_DAY: DayState = { closed: false, open: '07:00', close: '21:00' };

/** The editor's state for an API value (absent or null: always open). */
export function hoursFrom(value: unknown): HoursState {
  const hours = value as {
    week?: Record<string, { open: string; close: string } | null>;
    closedDates?: { date: string; label: string }[];
  } | null;
  if (hours === null || hours === undefined || typeof hours !== 'object' || !hours.week) {
    return {
      alwaysOpen: true,
      week: Object.fromEntries(WEEKDAYS.map((day) => [day, DEFAULT_DAY])) as HoursState['week'],
      closedDates: [],
    };
  }
  return {
    alwaysOpen: false,
    week: Object.fromEntries(
      WEEKDAYS.map((day) => {
        const opening = hours.week?.[day];
        return [
          day,
          opening === null || opening === undefined
            ? { ...DEFAULT_DAY, closed: true }
            : { closed: false, open: opening.open, close: opening.close },
        ];
      }),
    ) as HoursState['week'],
    closedDates: hours.closedDates ?? [],
  };
}

/** The API value: null for always open, undefined when a time or a date is malformed. */
export function hoursValue(state: HoursState): unknown {
  if (state.alwaysOpen) return null;
  const week: Record<string, { open: string; close: string } | null> = {};
  for (const day of WEEKDAYS) {
    const entry = state.week[day];
    if (entry.closed) {
      week[day] = null;
      continue;
    }
    if (!TIME.test(entry.open) || !TIME.test(entry.close) || entry.open >= entry.close) {
      return undefined;
    }
    week[day] = { open: entry.open, close: entry.close };
  }
  const dates = state.closedDates.filter((item) => item.date !== '' || item.label.trim() !== '');
  if (dates.some((item) => !DATE.test(item.date) || item.label.trim() === '')) return undefined;
  return {
    week,
    closedDates: dates.map((item) => ({ date: item.date, label: item.label.trim() })),
  };
}

export function HoursEditor({
  value,
  onChange,
  disabled,
  error,
  area,
}: {
  readonly value: HoursState;
  readonly onChange: (next: HoursState) => void;
  readonly disabled: boolean;
  readonly error?: string | undefined;
  /**
   * One service area's own hours (owner decision 2026-12-16): "no hours" then means the area
   * follows the Market's hours, not open around the clock.
   */
  readonly area?: string;
}) {
  const t = useTranslations();
  const setDay = (day: Weekday, next: Partial<DayState>) =>
    onChange({ ...value, week: { ...value.week, [day]: { ...value.week[day], ...next } } });
  const setDate = (index: number, next: Partial<{ date: string; label: string }>) =>
    onChange({
      ...value,
      closedDates: value.closedDates.map((item, at) =>
        at === index ? { ...item, ...next } : item,
      ),
    });
  return (
    <>
      <Card
        title={
          area === undefined ? t('settings.card.week') : t('settings.card.area-week', { area })
        }
      >
        <div className="flex flex-col gap-4">
          <CheckboxRow
            label={
              area === undefined
                ? t('settings.hours.always-open')
                : t('settings.hours.same-as-market', { area })
            }
            help={
              area === undefined
                ? t('settings.hours.always-open-help')
                : t('settings.hours.same-as-market-help')
            }
            checked={value.alwaysOpen}
            disabled={disabled}
            onChange={(event) => onChange({ ...value, alwaysOpen: event.target.checked })}
          />
          {error === undefined ? null : <p className="text-sm text-critical-fg">{error}</p>}
          {value.alwaysOpen
            ? null
            : WEEKDAYS.map((day) => {
                const entry = value.week[day];
                return (
                  <fieldset
                    key={day}
                    className="grid gap-3 sm:grid-cols-[8rem_1fr_1fr] sm:items-end"
                  >
                    <legend className="sr-only">{t(`settings.day.${day}`)}</legend>
                    <CheckboxRow
                      label={t('settings.hours.closed-day', { day: t(`settings.day.${day}`) })}
                      checked={entry.closed}
                      disabled={disabled}
                      onChange={(event) => setDay(day, { closed: event.target.checked })}
                    />
                    {entry.closed ? null : (
                      <>
                        <TextField
                          type="time"
                          step={900}
                          label={t('settings.hours.opens', { day: t(`settings.day.${day}`) })}
                          value={entry.open}
                          disabled={disabled}
                          onChange={(event) => setDay(day, { open: event.target.value })}
                        />
                        <TextField
                          type="time"
                          step={900}
                          label={t('settings.hours.closes', { day: t(`settings.day.${day}`) })}
                          value={entry.close}
                          disabled={disabled}
                          onChange={(event) => setDay(day, { close: event.target.value })}
                        />
                      </>
                    )}
                  </fieldset>
                );
              })}
        </div>
      </Card>
      {value.alwaysOpen ? null : (
        <Card
          title={
            area === undefined
              ? t('settings.card.closed-dates')
              : t('settings.card.area-closed-dates', { area })
          }
        >
          <div className="flex flex-col gap-4">
            <p className="text-sm text-fg-muted">{t('settings.hours.closed-dates-help')}</p>
            {value.closedDates.map((item, index) => (
              <div key={index} className="grid gap-3 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
                <TextField
                  type="date"
                  label={t('settings.hours.date')}
                  value={item.date}
                  disabled={disabled}
                  onChange={(event) => setDate(index, { date: event.target.value })}
                />
                <TextField
                  label={t('settings.hours.label')}
                  maxLength={60}
                  value={item.label}
                  disabled={disabled}
                  onChange={(event) => setDate(index, { label: event.target.value })}
                />
                <Button
                  type="button"
                  variant="secondary"
                  disabled={disabled}
                  onClick={() =>
                    onChange({
                      ...value,
                      closedDates: value.closedDates.filter((_, at) => at !== index),
                    })
                  }
                >
                  {t('settings.hours.remove-date')}
                </Button>
              </div>
            ))}
            <div>
              <Button
                type="button"
                variant="secondary"
                disabled={disabled || value.closedDates.length >= 100}
                onClick={() =>
                  onChange({
                    ...value,
                    closedDates: [...value.closedDates, { date: '', label: '' }],
                  })
                }
              >
                {t('settings.hours.add-date')}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </>
  );
}
