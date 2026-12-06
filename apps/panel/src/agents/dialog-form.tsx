'use client';

import { Banner, Button, Dialog, Select, TextField, type ButtonVariant } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';

export type DialogField =
  | {
      readonly kind: 'text' | 'email' | 'date' | 'month' | 'textarea';
      readonly name: string;
      readonly label: string;
      readonly help?: string;
      readonly maxLength?: number;
      readonly initial?: string;
      readonly inputMode?: 'decimal' | 'text';
    }
  | {
      readonly kind: 'select';
      readonly name: string;
      readonly label: string;
      readonly help?: string;
      readonly options: readonly { readonly value: string; readonly label: string }[];
      readonly initial?: string;
    };

export interface DialogFormCopy {
  readonly button: string;
  /** The button's accessible name when rows repeat the label (WCAG 2.5.3: starts with it). */
  readonly name?: string;
  readonly title: string;
  readonly intro?: string;
  readonly action: string;
  readonly cancel: string;
  /** The notice after success; none when `onDone` shows the answer itself. */
  readonly done?: string;
}

export type Checked =
  | { readonly ok: true; readonly body: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly errors: Readonly<Record<string, string>> };

/**
 * A command with a few fields in a dialog (set a rate, add a referral, raise a flag): the
 * caller's `check` turns the typed values into the POST body or field errors, the body goes to
 * the relay with the CSRF token, and the page is read again. The API validates everything again.
 */
export function DialogForm<T>({
  copy,
  fields,
  path,
  check,
  csrfToken,
  onDone,
  variant = 'secondary',
  errorScope = 'agents',
}: {
  readonly copy: DialogFormCopy;
  readonly fields: readonly DialogField[];
  readonly path: string;
  readonly check: (values: Readonly<Record<string, string>>) => Checked;
  readonly csrfToken: string;
  readonly onDone?: (answer: T) => void;
  readonly variant?: ButtonVariant;
  readonly errorScope?: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const formId = useId();
  const initial = () => Object.fromEntries(fields.map((f) => [f.name, f.initial ?? '']));
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    const checked = check(values);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<T>('POST', path, checked.body, csrfToken);
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(t, result.failure.code, errorScope));
      return;
    }
    setOpen(false);
    setValues(initial());
    if (copy.done !== undefined) notify({ tone: 'success', text: copy.done });
    onDone?.(result.body);
    router.refresh();
  }

  const change = (name: string, value: string) => {
    setValues((now) => ({ ...now, [name]: value }));
    setErrors((now) => {
      const rest = { ...now };
      delete rest[name];
      return rest;
    });
  };

  return (
    <>
      <Button
        variant={variant}
        aria-label={copy.name}
        onClick={() => {
          setProblem(null);
          setErrors({});
          setOpen(true);
        }}
      >
        {copy.button}
      </Button>
      <Dialog
        open={open}
        title={copy.title}
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              {copy.cancel}
            </Button>
            <Button type="submit" form={formId} loading={pending}>
              {copy.action}
            </Button>
          </>
        }
      >
        <form
          method="post"
          id={formId}
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
          noValidate
        >
          {copy.intro === undefined ? null : <p>{copy.intro}</p>}
          {fields.map((field) =>
            field.kind === 'select' ? (
              <Select
                key={field.name}
                label={field.label}
                help={field.help}
                options={field.options}
                value={values[field.name] ?? ''}
                error={errors[field.name]}
                onChange={(event) => change(field.name, event.target.value)}
              />
            ) : field.kind === 'textarea' ? (
              <AreaField
                key={field.name}
                label={field.label}
                help={field.help}
                maxLength={field.maxLength}
                value={values[field.name] ?? ''}
                error={errors[field.name]}
                onChange={(value) => change(field.name, value)}
              />
            ) : (
              <TextField
                key={field.name}
                label={field.label}
                help={field.help}
                type={field.kind}
                placeholder={field.kind === 'month' ? 'YYYY-MM' : undefined}
                inputMode={field.inputMode}
                value={values[field.name] ?? ''}
                maxLength={field.maxLength}
                error={errors[field.name]}
                autoComplete="off"
                onChange={(event) => change(field.name, event.target.value)}
              />
            ),
          )}
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </form>
      </Dialog>
    </>
  );
}

/** A labelled multi-line field with help and error text, styled like the kit's text field. */
function AreaField({
  label,
  help,
  maxLength,
  value,
  error,
  onChange,
}: {
  readonly label: string;
  readonly help?: string | undefined;
  readonly maxLength?: number | undefined;
  readonly value: string;
  readonly error?: string | undefined;
  readonly onChange: (value: string) => void;
}) {
  const id = useId();
  const described = [
    help === undefined ? null : `${id}-help`,
    error === undefined ? null : `${id}-error`,
  ]
    .filter((part) => part !== null)
    .join(' ');
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <textarea
        id={id}
        rows={4}
        value={value}
        maxLength={maxLength}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={described === '' ? undefined : described}
        className="min-h-24 w-full rounded-md border border-line-input bg-surface px-3 py-2 text-fg focus-visible:outline-2 focus-visible:outline-focus"
        onChange={(event) => onChange(event.target.value)}
      />
      {help === undefined ? null : (
        <p id={`${id}-help`} className="text-sm text-fg-muted">
          {help}
        </p>
      )}
      {error === undefined ? null : (
        <p id={`${id}-error`} className="text-sm text-critical-fg">
          {error}
        </p>
      )}
    </div>
  );
}
