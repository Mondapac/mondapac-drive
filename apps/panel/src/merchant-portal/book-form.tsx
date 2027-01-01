'use client';

import { Banner, Button, Card, Select, TextField } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { ProblemBanner } from '../auth/problem-banner.tsx';
import { formatMoney } from '../ops/money.ts';
import { VEHICLES } from '../ops/types.ts';
import { useMarketTimeZone } from '../shared/market-zone.ts';
import {
  bookingBodyOf,
  bookingErrors,
  quoteBodyOf,
  type BookingValues,
  type StopValues,
} from './booking.ts';
import { problemText } from './problem.ts';
import type { Quote } from './types.ts';

const AREA =
  'min-h-20 w-full rounded-md border border-line-input bg-surface px-3 py-2 text-fg focus-visible:outline-2 focus-visible:outline-focus';

/**
 * Book one delivery: fill the form, get the price, confirm. Any change drops the price, and the
 * booking sends the quoted total so a changed price is refused rather than charged.
 */
export function BookForm({
  initial,
  scheduled,
  csrfToken,
}: {
  readonly initial: BookingValues;
  /** The scheduled-orders feature is on. */
  readonly scheduled: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const timeZone = useMarketTimeZone();
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [quote, setQuote] = useState<Quote | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  // One key for one quoted booking, so a retry after a lost answer books once.
  const idempotencyKey = useRef<string>('');

  const change = (patch: Partial<BookingValues>, cleared: readonly string[]) => {
    setValues((now) => ({ ...now, ...patch }));
    setQuote(null);
    setErrors((now) =>
      Object.fromEntries(Object.entries(now).filter(([key]) => !cleared.includes(key))),
    );
  };
  const errorOf = (key: string) =>
    errors[key] === undefined ? undefined : t(`merchantPortal.book.error.${errors[key]}`);

  async function send<T>(path: string, body: unknown) {
    if (inFlight.current) return null;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<T>('POST', path, body, csrfToken);
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      if (result.failure.code === 'quote.price-changed') setQuote(null);
      setProblem(problemText(t, result.failure));
      if (result.failure.code === 'access.denied') router.refresh();
    }
    return result;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = bookingErrors(values);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setProblem(t('merchantPortal.book.fix'));
      return;
    }
    if (quote === null) {
      const result = await send<Quote>('merchant-portal/quotes', quoteBodyOf(values, timeZone));
      if (result?.ok === true) {
        idempotencyKey.current = crypto.randomUUID();
        setQuote(result.body);
      }
      return;
    }
    const result = await send<{ id: string }>('merchant-portal/deliveries', {
      ...bookingBodyOf(values, timeZone, quote.total.amount),
      idempotencyKey: idempotencyKey.current,
    });
    if (result?.ok === true) router.push(`/merchant/deliveries/${result.body.id}?booked=1`);
  }

  const stopFields = (side: 'pickup' | 'dropoff') => {
    const stop = values[side];
    const input = (name: keyof StopValues) => ({
      name: `${side}.${name}`,
      label: t(`merchantPortal.book.field.${name}`),
      value: stop[name],
      error: errorOf(`${side}.${name}`),
      onChange: (event: { target: { value: string } }) =>
        change({ [side]: { ...stop, [name]: event.target.value } }, [`${side}.${name}`]),
    });
    const notesId = `${side}-notes`;
    return (
      <Card title={t(`merchantPortal.book.${side}`)}>
        <TextField {...input('address')} maxLength={300} />
        <TextField {...input('postcode')} maxLength={10} />
        <TextField {...input('contactName')} maxLength={120} />
        <TextField {...input('contactPhone')} type="tel" dir="ltr" maxLength={20} />
        <div className="flex flex-col gap-1.5">
          <label htmlFor={notesId} className="text-sm font-medium">
            {t('merchantPortal.book.field.notes')}
          </label>
          <textarea
            id={notesId}
            className={AREA}
            maxLength={500}
            value={stop.notes}
            onChange={(event) => change({ [side]: { ...stop, notes: event.target.value } }, [])}
          />
        </div>
      </Card>
    );
  };

  return (
    <form method="post" noValidate onSubmit={(event) => void submit(event)}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 xl:grid-cols-2">
          {stopFields('pickup')}
          {stopFields('dropoff')}
        </div>
        <Card title={t('merchantPortal.book.parcel')}>
          <div className="grid gap-4 md:grid-cols-2">
            <TextField
              label={t('merchantPortal.book.field.reference')}
              help={t('merchantPortal.book.field.reference-help')}
              maxLength={128}
              value={values.externalReference}
              onChange={(e) => change({ externalReference: e.target.value }, ['externalReference'])}
            />
            <Select
              label={t('merchantPortal.book.field.temperature')}
              value={values.temperature}
              options={(['ambient', 'chilled', 'frozen'] as const).map((value) => ({
                value,
                label: t(`deliveries.temperature.${value}`),
              }))}
              onChange={(e) =>
                change({ temperature: e.target.value as BookingValues['temperature'] }, [])
              }
            />
            <TextField
              label={t('merchantPortal.book.field.weight')}
              inputMode="decimal"
              error={errorOf('weight')}
              value={values.weight}
              onChange={(e) => change({ weight: e.target.value }, ['weight'])}
            />
            <TextField
              label={t('merchantPortal.book.field.volume')}
              inputMode="numeric"
              error={errorOf('volume')}
              value={values.volume}
              onChange={(e) => change({ volume: e.target.value }, ['volume'])}
            />
            <Select
              label={t('merchantPortal.book.field.vehicle')}
              value={values.vehicle}
              placeholder={t('merchantPortal.book.field.any-vehicle')}
              options={VEHICLES.map((value) => ({
                value,
                label: t(`deliveries.vehicle.${value}`),
              }))}
              onChange={(e) => change({ vehicle: e.target.value as BookingValues['vehicle'] }, [])}
            />
            {scheduled ? (
              <Select
                label={t('merchantPortal.book.field.when')}
                value={values.mode}
                options={[
                  { value: 'on_demand', label: t('merchantPortal.book.now') },
                  { value: 'scheduled', label: t('merchantPortal.book.scheduled') },
                ]}
                onChange={(e) => change({ mode: e.target.value as BookingValues['mode'] }, [])}
              />
            ) : null}
            {values.mode === 'scheduled' ? (
              <>
                <TextField
                  type="datetime-local"
                  label={t('merchantPortal.book.field.window-start')}
                  error={errorOf('windowStart')}
                  value={values.windowStart}
                  onChange={(e) => change({ windowStart: e.target.value }, ['windowStart'])}
                />
                <TextField
                  type="datetime-local"
                  label={t('merchantPortal.book.field.window-end')}
                  error={errorOf('windowEnd')}
                  value={values.windowEnd}
                  onChange={(e) => change({ windowEnd: e.target.value }, ['windowEnd'])}
                />
              </>
            ) : null}
          </div>
        </Card>
        {problem === null ? null : <ProblemBanner message={problem} />}
        <div aria-live="polite">
          {quote === null ? null : (
            <Banner tone="info" title={t('merchantPortal.book.price')}>
              <p className="text-2xl font-semibold">{formatMoney(quote.total, locale)}</p>
              <p>
                {t('merchantPortal.book.price-detail', {
                  tax: formatMoney(quote.tax, locale),
                  km: (quote.distanceMetres / 1000).toFixed(1),
                  vehicle: t(`deliveries.vehicle.${quote.vehicle}`),
                })}
              </p>
            </Banner>
          )}
        </div>
        <div>
          <Button type="submit" loading={pending}>
            {quote === null ? t('merchantPortal.book.get-price') : t('merchantPortal.book.confirm')}
          </Button>
        </div>
      </div>
    </form>
  );
}
