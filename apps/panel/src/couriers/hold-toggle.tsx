'use client';

import { Banner, CheckboxRow } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';

/**
 * "Keep out of automatic dispatch" for one courier (package 80): while ticked the smart
 * dispatcher never offers or assigns them a delivery, but a dispatcher still can. The state shown
 * comes from the dispatch board's held couriers, read when the page loads; the tick is optimistic
 * and goes back if the API refuses. `courierId` is the courier's account id.
 */
export function HoldToggle({
  courierId,
  held,
  csrfToken,
}: {
  readonly courierId: string;
  readonly held: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const [checked, setChecked] = useState(held);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function change(next: boolean): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setChecked(next);
    setProblem(null);
    const result = await callApi(
      'POST',
      `dispatch/admin/couriers/${courierId}/manual-only`,
      { manualOnly: next },
      csrfToken,
    );
    inFlight.current = false;
    if (!result.ok) {
      setChecked(!next);
      setProblem(messageFor(t, result.failure.code, 'deliveries'));
      return;
    }
    notify({
      tone: 'success',
      text: t(next ? 'courier-profile.hold.on-done' : 'courier-profile.hold.off-done'),
    });
    router.refresh();
  }

  return (
    <div className="mb-4 flex flex-col gap-2">
      <CheckboxRow
        label={t('courier-profile.hold.label')}
        help={t('courier-profile.hold.help')}
        checked={checked}
        onChange={(event) => void change(event.target.checked)}
      />
      {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
    </div>
  );
}
