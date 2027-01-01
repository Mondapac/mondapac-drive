'use client';

// Commands of the portal: a button (with an optional confirmation) that sends one request and reads
// the page again, and the shown-once dialog for a new secret.
import { Banner, Button, Dialog, type ButtonVariant } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useNotice } from '../ops/notice.tsx';
import { problemText } from './problem.ts';

/** Shows a secret once: it lives only in the caller's state and is dropped on close. */
export function SecretDialog({
  title,
  body,
  label,
  secret,
  onClose,
}: {
  readonly title: string;
  readonly body: string;
  readonly label: string;
  readonly secret: string | null;
  readonly onClose: () => void;
}) {
  const t = useTranslations('merchantPortal.secret');
  const [copied, setCopied] = useState(false);
  const close = () => {
    setCopied(false);
    onClose();
  };
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <Dialog
      open={secret !== null}
      title={title}
      onClose={close}
      actions={<Button onClick={close}>{t('done')}</Button>}
    >
      {secret === null ? null : (
        <div className="flex flex-col gap-4">
          <Banner tone="attention">{body}</Banner>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium" id="merchant-secret-label">
              {label}
            </span>
            <output
              aria-labelledby="merchant-secret-label"
              className="block select-all break-all whitespace-pre-wrap rounded-md border border-line bg-muted p-3 font-mono text-sm"
              data-testid="secret"
            >
              {secret}
            </output>
          </div>
          <div>
            <Button variant="secondary" onClick={() => void copy(secret)}>
              {copied ? t('copied') : t('copy')}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function CommandButton<T>({
  label,
  name,
  method = 'POST',
  path,
  body,
  csrfToken,
  done,
  confirm,
  onDone,
  variant = 'secondary',
}: {
  readonly label: string;
  /** Accessible name where rows repeat the label; starts with it (WCAG 2.5.3). */
  readonly name?: string;
  readonly method?: 'POST' | 'DELETE';
  readonly path: string;
  readonly body?: Readonly<Record<string, unknown>>;
  readonly csrfToken: string;
  readonly done?: string;
  readonly confirm: { readonly title: string; readonly body: string; readonly action: string };
  readonly onDone?: (answer: T) => void;
  readonly variant?: ButtonVariant;
}) {
  const t = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function run() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<T>(
      method,
      path,
      method === 'DELETE' ? undefined : (body ?? {}),
      csrfToken,
    );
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
          setProblem(null);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <Dialog
        open={open}
        title={confirm.title}
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              {t('merchantPortal.common.keep')}
            </Button>
            <Button variant="destructive" loading={pending} onClick={() => void run()}>
              {confirm.action}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p>{confirm.body}</p>
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </div>
      </Dialog>
    </>
  );
}
