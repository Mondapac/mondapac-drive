'use client';

import { Banner, Button, Dialog } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { ApiResult } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { runSequence, type Outcome } from './sequence.ts';

export interface SequenceItem {
  readonly key: string;
  /** What the results list calls this row: a courier's name or an address. */
  readonly label: string;
}

/**
 * A dialog that does one thing per item through the relay, one call after another, and then lists
 * what happened to each item (done, not done and why, not tried). It is the body of the bulk
 * message, bulk force offline and bulk invite. The form posts like every panel form; the client
 * only enhances it, so a submit before the page is ready goes nowhere harmful (proxy.ts, 70b).
 */
export function SequenceDialog({
  open,
  onClose,
  title,
  intro,
  action,
  items,
  call,
  fields,
  valid,
  doneLabel,
  skippedLabel,
  errorScope = 'courier-profile',
  formId,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly intro: string;
  readonly action: string;
  readonly items: readonly SequenceItem[];
  readonly call: (item: SequenceItem) => Promise<ApiResult<unknown>>;
  /** The fields of the form (a text, a reason); they live in the caller's state. */
  readonly fields: ReactNode;
  /** The problem with the fields, shown before anything is sent; null when they are fine. */
  readonly valid: () => string | null;
  readonly doneLabel: string;
  readonly skippedLabel: string;
  readonly errorScope?: string;
  readonly formId: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<readonly Outcome<SequenceItem>[] | null>(null);
  const inFlight = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current || outcomes !== null) return;
    const wrong = valid();
    if (wrong !== null) {
      setProblem(wrong);
      return;
    }
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await runSequence(items, call);
    inFlight.current = false;
    setPending(false);
    setOutcomes(result);
    router.refresh();
  }

  const close = () => {
    setOutcomes(null);
    setProblem(null);
    onClose();
  };
  const sent = outcomes?.filter((outcome) => outcome.state === 'done').length ?? 0;

  return (
    <Dialog
      open={open}
      title={title}
      onClose={close}
      actions={
        outcomes === null ? (
          <>
            <Button variant="secondary" onClick={close} disabled={pending}>
              {t('ops.cancel')}
            </Button>
            <Button type="submit" form={formId} loading={pending}>
              {action}
            </Button>
          </>
        ) : (
          <Button onClick={close}>{t('ops.close')}</Button>
        )
      }
    >
      {outcomes === null ? (
        <form
          method="post"
          id={formId}
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
          noValidate
        >
          <p>{intro}</p>
          {fields}
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </form>
      ) : (
        <div className="flex flex-col gap-3" role="status">
          <p className="font-medium">
            {t('roster.bulk.summary', { done: sent, total: outcomes.length })}
          </p>
          <ul className="flex flex-col gap-1">
            {outcomes.map((outcome) => (
              <li key={outcome.item.key} className="break-words">
                <span className="font-medium">{outcome.item.label}</span>
                {': '}
                {outcome.state === 'done'
                  ? doneLabel
                  : outcome.state === 'skipped'
                    ? skippedLabel
                    : messageFor(t, outcome.code, errorScope)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
