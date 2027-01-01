'use client';

import { Badge, Button, Card, TextField } from '@mondapac-drive/ui';
import { useState } from 'react';
import { CommandDialog } from './command-dialog.tsx';
import { useCommand } from './command.ts';
import type { HoldReason, ManualHold } from './types.ts';

const CHOICES = ['hold', 'release', 'none'] as const;

/** Whether new bookings are stopped, why, and the admin's override of the rules. */
export function CreditHoldCard({
  merchantId,
  held,
  manualHold,
  manualHoldReason,
  ruleHold,
  canManage,
  csrfToken,
}: {
  readonly merchantId: string;
  readonly held: boolean;
  readonly manualHold: ManualHold;
  readonly manualHoldReason: string | null;
  readonly ruleHold: HoldReason | null;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const { t, notify, pending, problem, setProblem, run } = useCommand(csrfToken);
  const [choice, setChoice] = useState<ManualHold | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();

  async function submit(hold: ManualHold): Promise<void> {
    const text = hold === 'none' ? '' : reason.trim();
    if (hold !== 'none' && text === '') {
      setError(t('payments.reason-error'));
      return;
    }
    const result = await run('POST', `accounts/${merchantId}/credit-hold`, { hold, reason: text });
    if (result === null) return;
    setChoice(null);
    notify({ tone: 'success', text: t(`payments.hold.done.${hold}`) });
  }

  return (
    <Card title={t('payments.hold.title')}>
      <p className="flex flex-wrap items-center gap-2">
        <Badge tone={held ? 'critical' : 'success'}>
          {t(held ? 'payments.hold.held' : 'payments.hold.open')}
        </Badge>
        <span className="text-sm text-fg-muted">
          {t(held ? 'payments.hold.held-body' : 'payments.hold.open-body')}
        </span>
      </p>
      <dl className="grid gap-3 text-sm">
        <div>
          <dt className="font-medium">{t('payments.hold.decided-by')}</dt>
          <dd className="text-fg-muted">
            {t(`payments.hold.manual.${manualHold}`)}
            {manualHoldReason === null ? null : (
              <span className="block break-words">{manualHoldReason}</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="font-medium">{t('payments.hold.rules')}</dt>
          <dd className="text-fg-muted">
            {ruleHold === null
              ? t('payments.hold.rules-clear')
              : t(`payments.hold.reason.${ruleHold}`)}
            {ruleHold !== null && !held && manualHold === 'none' ? (
              <span className="block">{t('payments.hold.shadow-note')}</span>
            ) : null}
          </dd>
        </div>
      </dl>
      {canManage ? (
        <div className="flex flex-wrap gap-3">
          {CHOICES.filter((value) => value !== manualHold).map((value) => (
            <Button
              key={value}
              variant={value === 'hold' ? 'destructive' : 'secondary'}
              onClick={() => {
                setReason('');
                setError(undefined);
                setProblem(null);
                setChoice(value);
              }}
            >
              {t(`payments.hold.action.${value}`)}
            </Button>
          ))}
        </div>
      ) : null}
      <CommandDialog
        open={choice !== null}
        title={t(`payments.hold.action.${choice ?? 'none'}`)}
        submit={t(`payments.hold.action.${choice ?? 'none'}`)}
        destructive={choice === 'hold'}
        pending={pending}
        problem={problem}
        onClose={() => setChoice(null)}
        onSubmit={() => {
          if (choice !== null) void submit(choice);
        }}
      >
        <p>{t(`payments.hold.explain.${choice ?? 'none'}`)}</p>
        {choice === 'none' ? null : (
          <TextField
            label={t('payments.reason')}
            maxLength={500}
            value={reason}
            error={error}
            onChange={(event) => {
              setReason(event.target.value);
              setError(undefined);
            }}
          />
        )}
      </CommandDialog>
    </Card>
  );
}
