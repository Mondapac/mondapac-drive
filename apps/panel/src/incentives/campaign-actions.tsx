'use client';

import { Banner, Button, Dialog, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';

type Decision = 'approve' | 'reject' | 'cancel';

/**
 * Approve or reject a pending campaign (another admin than its creator), or cancel one that has
 * not finished. Reject and cancel take an optional note.
 */
export function CampaignActions({
  id,
  mayApprove,
  mayReject,
  mayCancel,
  csrfToken,
}: {
  readonly id: string;
  readonly mayApprove: boolean;
  readonly mayReject: boolean;
  readonly mayCancel: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('incentives.action');
  const tAll = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const [asking, setAsking] = useState<Decision | null>(null);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function decide(decision: Decision): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setProblem(null);
    const text = note.trim();
    const result = await callApi(
      'POST',
      `incentives/admin/campaigns/${id}/${decision}`,
      decision === 'approve' || text === '' ? {} : { note: text },
      csrfToken,
    );
    inFlight.current = false;
    setBusy(false);
    setAsking(null);
    if (!result.ok) {
      setProblem(messageFor(tAll, result.failure.code, 'incentives'));
      router.refresh();
      return;
    }
    setNote('');
    notify({ tone: 'success', text: t(`${decision}.done`) });
    router.refresh();
  }

  if (!mayApprove && !mayReject && !mayCancel) {
    return problem === null ? null : <Banner tone="critical">{problem}</Banner>;
  }
  return (
    <div className="flex flex-col gap-3">
      {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      <div className="flex flex-wrap gap-2">
        {mayApprove ? (
          <Button type="button" onClick={() => setAsking('approve')}>
            {t('approve.button')}
          </Button>
        ) : null}
        {mayReject ? (
          <Button type="button" variant="secondary" onClick={() => setAsking('reject')}>
            {t('reject.button')}
          </Button>
        ) : null}
        {mayCancel ? (
          <Button type="button" variant="secondary" onClick={() => setAsking('cancel')}>
            {t('cancel.button')}
          </Button>
        ) : null}
      </div>
      {asking === null ? null : (
        <Dialog
          open
          title={t(`${asking}.title`)}
          onClose={() => setAsking(null)}
          actions={
            <>
              <Button type="button" variant="secondary" onClick={() => setAsking(null)}>
                {t('keep')}
              </Button>
              <Button type="button" loading={busy} onClick={() => void decide(asking)}>
                {t(`${asking}.button`)}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p>{t(`${asking}.body`)}</p>
            {asking === 'approve' ? null : (
              <TextField
                label={t('note')}
                maxLength={200}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}
