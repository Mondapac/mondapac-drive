'use client';

import { Banner, Button, CheckboxRow, Dialog, Select } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { SUSPENSION_REASONS } from '../fleet/types.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';
import { DECISIONS, type Decision } from './types.ts';

export const REASON_MIN = 3;
export const REASON_MAX = 500;

/** The steps a decision takes, in order; pure, so the calls are tested without a dialog. */
export function decisionSteps(input: {
  readonly caseId: string;
  readonly fleetId: string | null;
  readonly decision: Decision;
  readonly reason: string;
  readonly suspensionReason: string;
  readonly messageCourier: boolean;
}): readonly { readonly path: string; readonly body: Record<string, unknown> }[] | null {
  const reason = input.reason.trim();
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) return null;
  const decide = {
    path: `integrity/admin/cases/${input.caseId}/decision`,
    body: { decision: input.decision, reason },
  };
  if (input.decision === 'suspend') {
    // Suspend first: the case closes only once the courier is actually suspended.
    if (input.fleetId === null) return null;
    if (!(SUSPENSION_REASONS as readonly string[]).includes(input.suspensionReason)) return null;
    return [
      {
        path: `fleet/admin/couriers/${input.fleetId}/suspend`,
        body: { reason: input.suspensionReason },
      },
      decide,
    ];
  }
  if (input.decision === 'warn' && input.messageCourier && input.fleetId !== null) {
    return [
      decide,
      { path: `fleet/admin/couriers/${input.fleetId}/messages`, body: { text: reason } },
    ];
  }
  return [decide];
}

/**
 * The one way a case is closed: an admin picks warn, require photo proof, suspend or dismiss and
 * writes why (handoff 99: never automatic, every decision audited). Suspend also suspends the
 * courier through the fleet API (its own key and audit); warn can send the reason to the courier
 * as a message.
 */
export function DecideCaseButton({
  caseId,
  fleetId,
  canSuspend,
  canMessage,
  csrfToken,
}: {
  readonly caseId: string;
  /** The fleet courier id, for suspend and the message; null when the session cannot read it. */
  readonly fleetId: string | null;
  readonly canSuspend: boolean;
  readonly canMessage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  const [decision, setDecision] = useState<Decision | ''>('');
  const [reason, setReason] = useState('');
  const [suspensionReason, setSuspensionReason] = useState('');
  const [messageCourier, setMessageCourier] = useState(true);
  const [wrong, setWrong] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  const offered = DECISIONS.filter(
    (value) => value !== 'suspend' || (canSuspend && fleetId !== null),
  );

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    const steps =
      decision === ''
        ? null
        : decisionSteps({
            caseId,
            fleetId,
            decision,
            reason,
            suspensionReason,
            messageCourier: messageCourier && canMessage,
          });
    if (steps === null) {
      setWrong(true);
      return;
    }
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    for (const [index, step] of steps.entries()) {
      const result = await callApi('POST', step.path, step.body, csrfToken);
      if (!result.ok) {
        inFlight.current = false;
        setPending(false);
        // A later step failed after an earlier one took effect: say exactly what happened.
        if (index > 0) {
          setOpen(false);
          notify({
            tone: 'critical',
            text: t(
              decision === 'suspend'
                ? 'integrity.decide.suspended-case-open'
                : 'integrity.decide.message-failed',
            ),
          });
          router.refresh();
          return;
        }
        setProblem(messageFor(t, result.failure.code, 'integrity'));
        return;
      }
    }
    inFlight.current = false;
    setPending(false);
    setOpen(false);
    notify({ tone: 'success', text: t('integrity.decide.done') });
    router.refresh();
  }

  const reasonError =
    wrong && (reason.trim().length < REASON_MIN || reason.trim().length > REASON_MAX)
      ? t('integrity.decide.reason-invalid')
      : undefined;

  return (
    <>
      <Button
        variant="primary"
        onClick={() => {
          setDecision('');
          setReason('');
          setSuspensionReason('');
          setMessageCourier(true);
          setWrong(false);
          setProblem(null);
          setOpen(true);
        }}
      >
        {t('integrity.decide.button')}
      </Button>
      <Dialog
        open={open}
        title={t('integrity.decide.title')}
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              {t('ops.cancel')}
            </Button>
            <Button
              variant={decision === 'suspend' ? 'destructive' : 'primary'}
              type="submit"
              form={`integrity-decide-${caseId}`}
              loading={pending}
            >
              {t('integrity.decide.action')}
            </Button>
          </>
        }
      >
        <form
          method="post"
          id={`integrity-decide-${caseId}`}
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
          noValidate
        >
          <p>{t('integrity.decide.body')}</p>
          <Select
            label={t('integrity.decide.decision')}
            placeholder={t('integrity.decide.choose')}
            value={decision}
            options={offered.map((value) => ({
              value,
              label: t(`integrity.decision-long.${value}`),
            }))}
            error={wrong && decision === '' ? t('integrity.decide.choose') : undefined}
            onChange={(event) => {
              setDecision(event.target.value as Decision | '');
            }}
          />
          {decision === 'suspend' ? (
            <Select
              label={t('fleet.reason')}
              placeholder={t('fleet.choose-reason')}
              value={suspensionReason}
              options={SUSPENSION_REASONS.map((value) => ({
                value,
                label: t(`fleet.suspension.${value}`),
              }))}
              error={wrong && suspensionReason === '' ? t('fleet.field-invalid') : undefined}
              onChange={(event) => setSuspensionReason(event.target.value)}
            />
          ) : null}
          <div className="flex flex-col gap-1.5">
            <label htmlFor={reasonId} className="text-sm font-medium text-fg">
              {t('integrity.decide.reason')}
            </label>
            <textarea
              id={reasonId}
              rows={4}
              maxLength={REASON_MAX}
              value={reason}
              aria-invalid={reasonError ? true : undefined}
              aria-describedby={`${reasonId}-help${reasonError ? ` ${reasonId}-error` : ''}`}
              onChange={(event) => setReason(event.target.value)}
              className={`w-full rounded-md border bg-surface px-3 py-2 text-fg ${reasonError ? 'border-critical-solid' : 'border-line-input'}`}
            />
            <p id={`${reasonId}-help`} className="text-sm text-fg-muted">
              {t('integrity.decide.reason-help')}
            </p>
            {reasonError ? (
              <p id={`${reasonId}-error`} className="text-sm text-critical-fg">
                {reasonError}
              </p>
            ) : null}
          </div>
          {decision === 'warn' && canMessage && fleetId !== null ? (
            <CheckboxRow
              label={t('integrity.decide.message')}
              help={t('integrity.decide.message-help')}
              checked={messageCourier}
              onChange={(event) => setMessageCourier(event.target.checked)}
            />
          ) : null}
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </form>
      </Dialog>
    </>
  );
}
