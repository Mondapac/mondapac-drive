'use client';

import { Banner, Button, Dialog, Select, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';
import { majorText, minorOf } from './amount.ts';

/** The fields one incident step asks for; each is optional to the step. */
export interface ActionFields {
  /** A note: required unless `noteOptional`. */
  readonly note?: boolean;
  readonly noteOptional?: boolean;
  /** An amount in the Market's currency, at most `max` minor units either way. */
  readonly amount?: { readonly max: string; readonly signed: boolean; readonly initial?: string };
  /** The kinds of evidence an admin may add, with a link. */
  readonly evidence?: readonly string[];
}

const NOTE_MAX = 1000;

/**
 * One step on an incident (take, note, evidence, resolve, credit, decide, close, reopen, adjust
 * the courier): a button that opens a dialog with the step's fields, sends the version that was
 * read, and refreshes the page. Every refusal is a sentence (`incidents.error.<code>`), never the
 * raw code; the API checks every rule again.
 */
export function IncidentAction({
  incidentId,
  version,
  action,
  extra,
  label,
  title,
  body,
  fields = {},
  variant = 'secondary',
  disabled = false,
  disabledReason,
  currency,
  csrfToken,
  done,
}: {
  readonly incidentId: string;
  readonly version: number;
  /** The path after `incidents/admin/incidents/:id/`. */
  readonly action: string;
  /** Fixed values the step sends besides the version (e.g. `approve`). */
  readonly extra?: Readonly<Record<string, unknown>>;
  readonly label: string;
  readonly title: string;
  readonly body?: string;
  readonly fields?: ActionFields;
  readonly variant?: 'primary' | 'secondary' | 'destructive';
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly currency: string;
  readonly csrfToken: string;
  readonly done: string;
}) {
  const t = useTranslations('incidents.action');
  const all = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const noteId = useId();
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState(
    fields.amount?.initial === undefined ? '' : majorText(fields.amount.initial, currency),
  );
  const [kind, setKind] = useState(fields.evidence?.[0] ?? '');
  const [reference, setReference] = useState('');
  const [wrong, setWrong] = useState<Readonly<Record<string, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);

  function check(): Record<string, unknown> | null {
    const bad: Record<string, string> = {};
    const sent: Record<string, unknown> = { expectedVersion: version, ...extra };
    if (fields.note === true) {
      const text = note.trim();
      if (text === '' && fields.noteOptional !== true) bad['note'] = t('note-required');
      else if ([...text].length > NOTE_MAX) bad['note'] = t('note-long', { max: NOTE_MAX });
      else if (text !== '') sent['note'] = text;
    }
    if (fields.amount !== undefined) {
      const minor = minorOf(amount, currency, fields.amount.signed);
      const size = minor === null ? null : BigInt(minor.replace('-', ''));
      if (minor === null || size === null) bad['amount'] = t('amount-bad');
      else if (size > BigInt(fields.amount.max)) {
        bad['amount'] = t('amount-over', { max: majorText(fields.amount.max, currency) });
      } else sent['amount'] = minor;
    }
    if (fields.evidence !== undefined) {
      sent['kind'] = kind;
      const link = reference.trim();
      if (link === '' && note.trim() === '') bad['reference'] = t('evidence-empty');
      else if (link !== '' && !/^https:\/\/\S{4,290}$/u.test(link)) {
        bad['reference'] = t('evidence-link');
      } else if (link !== '') sent['reference'] = link;
      const text = note.trim();
      if ([...text].length > NOTE_MAX) bad['note'] = t('note-long', { max: NOTE_MAX });
      else if (text !== '') sent['note'] = text;
    }
    setWrong(bad);
    return Object.keys(bad).length === 0 ? sent : null;
  }

  async function run(): Promise<void> {
    if (inFlight.current) return;
    const sent = check();
    if (sent === null) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi(
      'POST',
      `incidents/admin/incidents/${incidentId}/${action}`,
      sent,
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(all, result.failure.code, 'incidents'));
      return;
    }
    setOpen(false);
    setNote('');
    setReference('');
    notify({ tone: 'success', text: done });
    router.refresh();
  }

  return (
    <>
      <Button
        variant={variant}
        disabled={disabled}
        aria-describedby={disabled && disabledReason ? reasonId : undefined}
        onClick={() => {
          setProblem(null);
          setWrong({});
          setOpen(true);
        }}
      >
        {label}
      </Button>
      {disabled && disabledReason ? (
        <span id={reasonId} className="sr-only">
          {disabledReason}
        </span>
      ) : null}
      <Dialog
        open={open}
        title={title}
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              {t('cancel')}
            </Button>
            <Button
              variant={variant === 'destructive' ? 'destructive' : 'primary'}
              loading={pending}
              onClick={() => void run()}
            >
              {label}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {body ? <p>{body}</p> : null}
          {fields.evidence === undefined ? null : (
            <>
              <Select
                label={t('evidence-kind')}
                value={kind}
                onChange={(event) => setKind(event.target.value)}
                options={fields.evidence.map((value) => ({
                  value,
                  label: all(`incidents.evidence.${value}`),
                }))}
              />
              <TextField
                label={t('evidence-reference')}
                help={t('evidence-reference-help')}
                value={reference}
                inputMode="url"
                error={wrong['reference']}
                onChange={(event) => setReference(event.target.value)}
              />
            </>
          )}
          {fields.amount === undefined ? null : (
            <TextField
              label={t('amount', { currency })}
              help={
                fields.amount.signed
                  ? t('amount-signed-help', { max: majorText(fields.amount.max, currency) })
                  : t('amount-help', { max: majorText(fields.amount.max, currency) })
              }
              value={amount}
              inputMode="decimal"
              error={wrong['amount']}
              onChange={(event) => setAmount(event.target.value)}
            />
          )}
          {fields.note === true || fields.evidence !== undefined ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={noteId} className="text-sm font-medium text-fg">
                {fields.noteOptional === true || fields.evidence !== undefined
                  ? t('note-optional')
                  : t('note')}
              </label>
              <textarea
                id={noteId}
                rows={4}
                maxLength={NOTE_MAX * 2}
                value={note}
                aria-invalid={wrong['note'] ? true : undefined}
                aria-describedby={wrong['note'] ? `${noteId}-error` : undefined}
                onChange={(event) => setNote(event.target.value)}
                className={`w-full rounded-md border bg-surface px-3 py-2 text-fg ${wrong['note'] ? 'border-critical-solid' : 'border-line-input'}`}
              />
              {wrong['note'] ? (
                <p id={`${noteId}-error`} className="text-sm text-critical-fg">
                  {wrong['note']}
                </p>
              ) : null}
            </div>
          ) : null}
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </div>
      </Dialog>
    </>
  );
}
