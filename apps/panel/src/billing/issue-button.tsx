'use client';

import { Banner, Button, Dialog } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';

/**
 * "Issue statement": closes a draft for good (its lines are fixed to it and the marketplace is
 * told). It asks first, sends the version that was read, and is disabled while the period is
 * still open, with the reason beside it. The API refuses an open period and a stale version too.
 */
export function IssueStatementButton({
  statementId,
  version,
  periodOpen,
  csrfToken,
}: {
  readonly statementId: string;
  readonly version: number;
  readonly periodOpen: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('billing.issue');
  const all = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function run(): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi(
      'POST',
      `billing/admin/statements/${statementId}/issue`,
      { expectedVersion: version },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(all, result.failure.code, 'billing'));
      return;
    }
    setOpen(false);
    notify({ tone: 'success', text: t('done') });
    router.refresh();
  }

  return (
    <>
      <Button
        disabled={periodOpen}
        aria-describedby={periodOpen ? 'issue-blocked' : undefined}
        onClick={() => {
          setProblem(null);
          setOpen(true);
        }}
      >
        {t('button')}
      </Button>
      {periodOpen ? (
        <p id="issue-blocked" className="basis-full text-sm text-fg-muted">
          {t('period-open')}
        </p>
      ) : null}
      <Dialog
        open={open}
        title={t('title')}
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              {t('keep')}
            </Button>
            <Button loading={pending} onClick={() => void run()}>
              {t('action')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p>{t('body')}</p>
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </div>
      </Dialog>
    </>
  );
}
