'use client';

// The actions that ask for money: a top-up and "charge now" (billing.payment.charge), and the
// requests that a second admin decides (billing.payment.approve).

import { Button, CheckboxRow, Select, TextField } from '@mondapac-drive/ui';
import { useLocale } from 'next-intl';
import { useState } from 'react';
import { formatMoney } from '../ops/money.ts';
import { displayOf } from '../settings/units.ts';
import { minorOf } from './amount.ts';
import { CommandDialog } from './command-dialog.tsx';
import { useCommand } from './command.ts';
import type { ChargeRow, Gateway, Terms } from './types.ts';

/** The notice for a charge the API tried at once: its outcome, never "done" for a failure. */
function useOutcome() {
  const command = (charge: ChargeRow, t: ReturnType<typeof useCommand>['t']) =>
    charge.status === 'failed'
      ? {
          tone: 'critical' as const,
          text: t('payments.charge.failed', { code: charge.failureCode ?? '-' }),
        }
      : charge.status === 'succeeded'
        ? { tone: 'success' as const, text: t('payments.charge.succeeded') }
        : { tone: 'success' as const, text: t('payments.charge.sent') };
  return command;
}

export function TopUpButton({
  merchantId,
  currency,
  csrfToken,
}: {
  readonly merchantId: string;
  readonly currency: string;
  readonly csrfToken: string;
}) {
  const { t, notify, pending, problem, setProblem, run } = useCommand(csrfToken);
  const outcome = useOutcome();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | undefined>();

  async function submit(): Promise<void> {
    const minor = minorOf(amount, currency);
    if (minor === null || minor === '0') {
      setError(t('payments.amount-error'));
      return;
    }
    const result = await run<ChargeRow>('POST', `accounts/${merchantId}/top-ups`, {
      amount: minor,
    });
    if (result === null) return;
    setOpen(false);
    notify(outcome(result.body, t));
  }

  return (
    <>
      <Button
        onClick={() => {
          setAmount('');
          setError(undefined);
          setProblem(null);
          setOpen(true);
        }}
      >
        {t('payments.top-up.button')}
      </Button>
      <CommandDialog
        open={open}
        title={t('payments.top-up.title')}
        submit={t('payments.top-up.submit')}
        pending={pending}
        problem={problem}
        onClose={() => setOpen(false)}
        onSubmit={() => void submit()}
      >
        <p>{t('payments.top-up.body')}</p>
        <TextField
          label={t('payments.amount', { currency })}
          inputMode="decimal"
          value={amount}
          error={error}
          onChange={(event) => {
            setAmount(event.target.value);
            setError(undefined);
          }}
        />
      </CommandDialog>
    </>
  );
}

export function ChargeNowButton({
  statementId,
  csrfToken,
}: {
  readonly statementId: string;
  readonly csrfToken: string;
}) {
  const { t, notify, pending, problem, setProblem, run } = useCommand(csrfToken);
  const outcome = useOutcome();
  const [open, setOpen] = useState(false);

  async function submit(): Promise<void> {
    const result = await run<ChargeRow>('POST', `statements/${statementId}/charge`, {});
    if (result === null) return;
    setOpen(false);
    notify(outcome(result.body, t));
  }

  return (
    <>
      <Button
        onClick={() => {
          setProblem(null);
          setOpen(true);
        }}
      >
        {t('payments.charge.now')}
      </Button>
      <CommandDialog
        open={open}
        title={t('payments.charge.now-title')}
        submit={t('payments.charge.now')}
        pending={pending}
        problem={problem}
        onClose={() => setOpen(false)}
        onSubmit={() => void submit()}
      >
        <p>{t('payments.charge.now-body')}</p>
      </CommandDialog>
    </>
  );
}

export function MarkPaidButton({
  statementId,
  csrfToken,
}: {
  readonly statementId: string;
  readonly csrfToken: string;
}) {
  const { t, notify, pending, problem, setProblem, run } = useCommand(csrfToken);
  const [open, setOpen] = useState(false);
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ reference?: string; reason?: string }>({});

  async function submit(): Promise<void> {
    const found = {
      ...(reference.trim() === '' ? { reference: t('payments.paid.reference-error') } : {}),
      ...(reason.trim() === '' ? { reason: t('payments.reason-error') } : {}),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const result = await run('POST', `statements/${statementId}/mark-paid-requests`, {
      reference: reference.trim(),
      reason: reason.trim(),
    });
    if (result === null) return;
    setOpen(false);
    notify({ tone: 'success', text: t('payments.request-sent') });
  }

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setReference('');
          setReason('');
          setErrors({});
          setProblem(null);
          setOpen(true);
        }}
      >
        {t('payments.paid.button')}
      </Button>
      <CommandDialog
        open={open}
        title={t('payments.paid.title')}
        submit={t('payments.send-request')}
        pending={pending}
        problem={problem}
        onClose={() => setOpen(false)}
        onSubmit={() => void submit()}
      >
        <p>{t('payments.paid.body')}</p>
        <TextField
          label={t('payments.paid.reference')}
          maxLength={100}
          value={reference}
          error={errors.reference}
          onChange={(event) => setReference(event.target.value)}
        />
        <TextField
          label={t('payments.reason')}
          maxLength={500}
          value={reason}
          error={errors.reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </CommandDialog>
    </>
  );
}

export function RefundButton({
  charge,
  csrfToken,
}: {
  readonly charge: ChargeRow;
  readonly csrfToken: string;
}) {
  const { t, notify, pending, problem, setProblem, run } = useCommand(csrfToken);
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; reason?: string }>({});
  const { currency } = charge;
  // Only to bound the field; the API decides what may be refunded.
  const left = BigInt(charge.amount) - BigInt(charge.refunded);
  const money = (value: string) => formatMoney({ amount: value, currency }, locale);

  async function submit(): Promise<void> {
    const minor = minorOf(amount, currency);
    const found = {
      ...(minor === null || minor === '0'
        ? { amount: t('payments.amount-error') }
        : BigInt(minor) > left
          ? { amount: t('payments.refund.too-much', { amount: money(String(left)) }) }
          : {}),
      ...(reason.trim() === '' ? { reason: t('payments.reason-error') } : {}),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const result = await run('POST', `charges/${charge.id}/refund-requests`, {
      amount: minor,
      reason: reason.trim(),
    });
    if (result === null) return;
    setOpen(false);
    notify({ tone: 'success', text: t('payments.request-sent') });
  }

  return (
    <>
      <Button
        variant="secondary"
        aria-label={t('payments.refund.button-name', { amount: money(charge.amount) })}
        onClick={() => {
          setAmount(String(displayOf('money', Number(left), currency)));
          setReason('');
          setErrors({});
          setProblem(null);
          setOpen(true);
        }}
      >
        {t('payments.refund.button')}
      </Button>
      <CommandDialog
        open={open}
        title={t('payments.refund.title')}
        submit={t('payments.send-request')}
        pending={pending}
        problem={problem}
        onClose={() => setOpen(false)}
        onSubmit={() => void submit()}
      >
        <p>{t('payments.refund.body', { amount: money(String(left)) })}</p>
        <TextField
          label={t('payments.amount', { currency })}
          inputMode="decimal"
          value={amount}
          error={errors.amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <TextField
          label={t('payments.reason')}
          maxLength={500}
          value={reason}
          error={errors.reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </CommandDialog>
    </>
  );
}

export function TermsRequestButton({
  merchantId,
  current,
  gateways,
  csrfToken,
}: {
  readonly merchantId: string;
  readonly current: {
    readonly terms: Terms;
    readonly termsDays: number;
    readonly creditLimit: string;
    readonly autoCharge: boolean;
    readonly gateway: Gateway;
    readonly currency: string;
  };
  readonly gateways: readonly Gateway[];
  readonly csrfToken: string;
}) {
  const { t, notify, pending, problem, setProblem, run } = useCommand(csrfToken);
  const { currency } = current;
  const blank = () => ({
    terms: current.terms,
    days: String(current.termsDays),
    limit: String(displayOf('money', Number(current.creditLimit), currency)),
    autoCharge: current.autoCharge,
    gateway: current.gateway,
    reason: '',
  });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(blank);
  const [errors, setErrors] = useState<{ days?: string; limit?: string; reason?: string }>({});

  async function submit(): Promise<void> {
    const limit = minorOf(form.limit, currency);
    const days = /^\d{1,2}$/u.test(form.days.trim()) ? Number(form.days) : null;
    const found = {
      ...(days === null || days > 90 ? { days: t('payments.terms-change.days-error') } : {}),
      ...(limit === null ? { limit: t('payments.terms-change.limit-error') } : {}),
      ...(form.reason.trim() === '' ? { reason: t('payments.reason-error') } : {}),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const result = await run('POST', `accounts/${merchantId}/terms-requests`, {
      terms: form.terms,
      termsDays: days,
      creditLimit: limit,
      autoCharge: form.autoCharge,
      gateway: form.gateway,
      reason: form.reason.trim(),
    });
    if (result === null) return;
    setOpen(false);
    notify({ tone: 'success', text: t('payments.request-sent') });
  }

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setForm(blank());
          setErrors({});
          setProblem(null);
          setOpen(true);
        }}
      >
        {t('payments.terms-change.button')}
      </Button>
      <CommandDialog
        open={open}
        title={t('payments.terms-change.title')}
        submit={t('payments.send-request')}
        pending={pending}
        problem={problem}
        onClose={() => setOpen(false)}
        onSubmit={() => void submit()}
      >
        <p>{t('payments.terms-change.body')}</p>
        <Select
          label={t('payments.label.terms')}
          value={form.terms}
          onChange={(event) => setForm({ ...form, terms: event.target.value as Terms })}
          options={(['prepaid', 'postpaid'] as const).map((value) => ({
            value,
            label: t(`payments.terms.${value}`),
          }))}
        />
        <TextField
          label={t('payments.terms-change.days')}
          inputMode="numeric"
          value={form.days}
          error={errors.days}
          onChange={(event) => setForm({ ...form, days: event.target.value })}
        />
        <TextField
          label={t('payments.terms-change.limit', { currency })}
          inputMode="decimal"
          value={form.limit}
          error={errors.limit}
          onChange={(event) => setForm({ ...form, limit: event.target.value })}
        />
        <CheckboxRow
          label={t('payments.terms-change.auto')}
          checked={form.autoCharge}
          onChange={(event) => setForm({ ...form, autoCharge: event.target.checked })}
        />
        <Select
          label={t('payments.label.gateway')}
          help={t('payments.terms-change.gateway-help')}
          value={form.gateway}
          onChange={(event) => setForm({ ...form, gateway: event.target.value as Gateway })}
          options={gateways.map((value) => ({ value, label: t(`payments.gateway.${value}`) }))}
        />
        <TextField
          label={t('payments.reason')}
          maxLength={500}
          value={form.reason}
          error={errors.reason}
          onChange={(event) => setForm({ ...form, reason: event.target.value })}
        />
      </CommandDialog>
    </>
  );
}
