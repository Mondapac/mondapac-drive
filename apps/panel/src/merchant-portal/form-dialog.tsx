'use client';

// A button that opens a small form in a dialog and sends it (invite, new key, edit details).
import { Banner, Button, Dialog, type ButtonVariant } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { useNotice } from '../ops/notice.tsx';
import { problemText } from './problem.ts';

export function FormDialog<V extends object, T = unknown>({
  button,
  name,
  title,
  action,
  method = 'POST',
  path,
  initial,
  check,
  fields,
  csrfToken,
  done,
  onDone,
  variant = 'secondary',
}: {
  readonly button: string;
  readonly name?: string;
  readonly title: string;
  readonly action: string;
  readonly method?: 'POST' | 'PUT' | 'PATCH';
  readonly path: string;
  readonly initial: V;
  /** The request body, or the sentence that says what is missing. */
  readonly check: (values: V) => { readonly body: unknown } | { readonly error: string };
  readonly fields: (values: V, set: (patch: Partial<V>) => void) => ReactNode;
  readonly csrfToken: string;
  readonly done?: string;
  readonly onDone?: (answer: T) => void;
  readonly variant?: ButtonVariant;
}) {
  const t = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<V>(initial);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    const checked = check(values);
    if ('error' in checked) {
      setProblem(checked.error);
      return;
    }
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<T>(method, path, checked.body, csrfToken);
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(problemText(t, result.failure));
      if (result.failure.code === 'access.denied') router.refresh();
      return;
    }
    setOpen(false);
    if (done !== undefined) notify({ tone: 'success', text: done });
    onDone?.(result.body);
    router.refresh();
  }

  return (
    <>
      <Button
        variant={variant}
        aria-label={name}
        onClick={() => {
          setValues(initial);
          setProblem(null);
          setOpen(true);
        }}
      >
        {button}
      </Button>
      <Dialog
        open={open}
        title={title}
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              {t('ops.cancel')}
            </Button>
            <Button type="submit" form={formId} loading={pending}>
              {action}
            </Button>
          </>
        }
      >
        <form
          method="post"
          id={formId}
          noValidate
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
        >
          {open ? fields(values, (patch) => setValues((now) => ({ ...now, ...patch }))) : null}
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </form>
      </Dialog>
    </>
  );
}
