'use client';

import { Button, TextField } from '@mondapac-drive/ui';
import { useState } from 'react';
import { CommandDialog } from './command-dialog.tsx';
import { useCommand } from './command.ts';

export type Decision = 'approve' | 'reject' | 'withdraw';

/** Approve or reject another admin's request (with a note), or withdraw one's own. */
export function DecisionButton({
  approvalId,
  decision,
  subject,
  csrfToken,
}: {
  readonly approvalId: string;
  readonly decision: Decision;
  /** What is decided, for the button's accessible name. */
  readonly subject: string;
  readonly csrfToken: string;
}) {
  const { t, notify, pending, problem, setProblem, run } = useCommand(csrfToken);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const label = t(`payments.decision.${decision}`);

  async function submit(): Promise<void> {
    const text = note.trim();
    const result =
      decision === 'withdraw'
        ? await run('POST', `approvals/${approvalId}/withdraw`, {})
        : await run('POST', `approvals/${approvalId}/decision`, {
            decision: decision === 'approve' ? 'approved' : 'rejected',
            ...(text === '' ? {} : { note: text }),
          });
    if (result === null) return;
    setOpen(false);
    notify({ tone: 'success', text: t(`payments.decision.done.${decision}`) });
  }

  return (
    <>
      <Button
        variant={decision === 'approve' ? 'primary' : 'secondary'}
        aria-label={`${label}: ${subject}`}
        onClick={() => {
          setNote('');
          setProblem(null);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <CommandDialog
        open={open}
        title={`${label}: ${subject}`}
        submit={label}
        destructive={decision === 'reject'}
        pending={pending}
        problem={problem}
        onClose={() => setOpen(false)}
        onSubmit={() => void submit()}
      >
        <p>{t(`payments.decision.explain.${decision}`)}</p>
        {decision === 'withdraw' ? null : (
          <TextField
            label={t('payments.decision.note')}
            optionalLabel={t('settings.optional')}
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </CommandDialog>
    </>
  );
}
