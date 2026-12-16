'use client';

import { Card, CheckboxRow, Select, TextField } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { formatMoney } from '../ops/money.ts';
import { previewQuote } from './quote-preview.ts';
import { scaledValue } from './units.ts';

type Temperature = 'ambient' | 'chilled' | 'frozen';

/**
 * What a merchant would pay for one delivery with the prices on the form (before they are
 * saved): a vehicle, a distance, the parcel's temperature and whether it is scheduled.
 */
export function QuotePreview({
  currency,
  taxRateBps,
  pricesIncludeTax,
  vehicles,
  coldChain,
  scheduledDiscountBps,
  minimumFare = 0,
}: {
  readonly currency: string;
  readonly taxRateBps: number;
  readonly pricesIncludeTax: boolean;
  readonly vehicles: readonly {
    readonly vehicle: string;
    readonly baseFee: number;
    readonly perKm: number;
  }[];
  readonly coldChain: Readonly<Record<Temperature, number>>;
  readonly scheduledDiscountBps: number;
  readonly minimumFare?: number;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [vehicle, setVehicle] = useState(vehicles[0]?.vehicle ?? '');
  const [km, setKm] = useState('5');
  const [temperature, setTemperature] = useState<Temperature>('ambient');
  const [scheduled, setScheduled] = useState(false);
  const rates = vehicles.find((item) => item.vehicle === vehicle) ?? vehicles[0];
  const metres = scaledValue(km, 3);
  const quote =
    rates === undefined || metres === null || metres > 1_000_000
      ? null
      : previewQuote(
          {
            baseFee: rates.baseFee,
            perKm: rates.perKm,
            coldChainFee: coldChain[temperature],
            scheduledDiscountBps,
            minimumFare,
            taxRateBps,
            pricesIncludeTax,
          },
          metres,
          scheduled,
        );
  const money = (amount: bigint) => formatMoney({ amount: amount.toString(), currency }, locale);
  return (
    <Card title={t('settings.preview.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('settings.preview.intro')}</p>
        <Select
          label={t('settings.preview.vehicle')}
          value={vehicle}
          onChange={(event) => setVehicle(event.target.value)}
          options={vehicles.map((item) => ({
            value: item.vehicle,
            label: item.vehicle,
          }))}
        />
        <TextField
          label={t('settings.preview.distance')}
          inputMode="decimal"
          value={km}
          onChange={(event) => setKm(event.target.value)}
          error={metres === null ? t('settings.unit-error.km') : undefined}
        />
        <Select
          label={t('settings.preview.temperature')}
          value={temperature}
          onChange={(event) => setTemperature(event.target.value as Temperature)}
          options={(['ambient', 'chilled', 'frozen'] as const).map((value) => ({
            value,
            label: t(`settings.preview.temp-${value}`),
          }))}
        />
        <CheckboxRow
          label={t('settings.preview.scheduled')}
          checked={scheduled}
          onChange={(event) => setScheduled(event.target.checked)}
        />
        <div className="rounded-md border border-line bg-subtle p-3" aria-live="polite">
          <p className="text-sm text-fg-muted">{t('settings.preview.pays')}</p>
          <p className="text-2xl font-semibold">{quote === null ? '-' : money(quote.total)}</p>
          {quote === null ? null : (
            <p className="text-sm text-fg-muted">
              {t(pricesIncludeTax ? 'settings.preview.tax-inside' : 'settings.preview.tax-on-top', {
                tax: money(quote.tax),
              })}
              {quote.discount > 0n
                ? ` ${t('settings.preview.discount', { discount: money(quote.discount) })}`
                : ''}
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
