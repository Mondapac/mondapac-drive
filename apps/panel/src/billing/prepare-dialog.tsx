'use client';

import { Banner, Button, Dialog, Select, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { isPeriodStart, lastEndedStart } from './period.ts';
import { PERIODS, type Period, type StatementDetail } from './types.ts';

export interface MerchantOption {
  readonly id: string;
  readonly name: string;
}

/**
 * "Prepare statement": a merchant (normally the marketplace alone), a period kind and the start
 * day. The start must be a Monday for a week and the 1st for a month, checked here and again by
 * the API. Preparing an existing draft refreshes it. On success the new statement opens.
 */
export function PrepareStatementButton({
  merchants,
  today,
  csrfToken,
  initialOpen = false,
}: {
  readonly merchants: readonly MerchantOption[];
  /** Today in the Market's zone (`YYYY-MM-DD`), for the suggested start. */
  readonly today: string;
  readonly csrfToken: string;
  readonly initialOpen?: boolean;
}) {
  const t = useTranslations('billing.prepare');
  const all = useTranslations();
  const router = useRouter();
  const [open, setOpen] = useState(initialOpen);
  const [merchantId, setMerchantId] = useState(merchants[0]?.id ?? '');
  const [period, setPeriod] = useState<Period>('week');
  const [start, setStart] = useState(lastEndedStart('week', today));
  const [startError, setStartError] = useState<string | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  function pickPeriod(next: Period): void {
    setPeriod(next);
    setStart(lastEndedStart(next, today));
    setStartError(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    if (merchantId === '') {
      setProblem(t('no-merchant'));
      return;
    }
    if (!isPeriodStart(period, start)) {
      setStartError(t(`bad-start.${period}`));
      return;
    }
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<StatementDetail>(
      'POST',
      'billing/admin/statements',
      { merchantId, period, periodStart: start },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(all, result.failure.code, 'billing'));
      return;
    }
    setOpen(false);
    router.push(`/billing/statements/${result.body.id}`);
  }

  return (
    <>
      <Button
        onClick={() => {
          setProblem(null);
          setOpen(true);
        }}
      >
        {t('button')}
      </Button>
      <Dialog
        open={open}
        title={t('title')}
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="prepare-statement" loading={pending}>
              {t('action')}
            </Button>
          </>
        }
      >
        <form
          method="post"
          id="prepare-statement"
          noValidate
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
        >
          <p className="text-sm text-fg-muted">{t('intro')}</p>
          {merchants.length === 0 ? (
            <Banner tone="attention">{t('no-merchant')}</Banner>
          ) : (
            <Select
              label={t('merchant')}
              value={merchantId}
              options={merchants.map((entry) => ({ value: entry.id, label: entry.name }))}
              onChange={(event) => setMerchantId(event.target.value)}
            />
          )}
          <Select
            label={t('period')}
            value={period}
            options={PERIODS.map((value) => ({ value, label: t(`kind.${value}`) }))}
            onChange={(event) => pickPeriod(event.target.value === 'month' ? 'month' : 'week')}
          />
          <TextField
            type="date"
            label={t('start')}
            help={t(`start-help.${period}`)}
            value={start}
            error={startError}
            onChange={(event) => {
              setStart(event.target.value);
              setStartError(undefined);
            }}
          />
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </form>
      </Dialog>
    </>
  );
}
