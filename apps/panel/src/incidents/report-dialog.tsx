'use client';

import { Banner, Button, Dialog, Select, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';
import { DELIVERY_OPTIONAL, type IncidentRow, type IncidentType } from './types.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const SUMMARY_MAX = 1000;

/**
 * "Report incident" from the panel (a phone call, an email): the type (only those switched on in
 * Settings > Incidents), the delivery's id (not needed for an accident or a safety report) and
 * what happened. Opens the new incident once it is saved.
 */
export function ReportIncidentButton({
  types,
  csrfToken,
  initialDeliveryId,
}: {
  readonly types: readonly IncidentType[];
  readonly csrfToken: string;
  readonly initialDeliveryId?: string;
}) {
  const t = useTranslations('incidents.new');
  const all = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const summaryId = useId();
  const [open, setOpen] = useState(initialDeliveryId !== undefined);
  const [type, setType] = useState<IncidentType | ''>(types[0] ?? '');
  const [deliveryId, setDeliveryId] = useState(initialDeliveryId ?? '');
  const [summary, setSummary] = useState('');
  const [wrong, setWrong] = useState<Readonly<Record<string, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);

  async function run(): Promise<void> {
    if (inFlight.current || type === '') return;
    const bad: Record<string, string> = {};
    const id = deliveryId.trim();
    const optional = DELIVERY_OPTIONAL.includes(type);
    if (id === '' && !optional) bad['delivery'] = t('delivery-required');
    else if (id !== '' && !UUID.test(id)) bad['delivery'] = t('delivery-bad');
    const text = summary.trim();
    if (text === '') bad['summary'] = t('summary-required');
    else if ([...text].length > SUMMARY_MAX) bad['summary'] = t('summary-long');
    setWrong(bad);
    if (Object.keys(bad).length > 0) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<IncidentRow>(
      'POST',
      'incidents/admin/incidents',
      { type, summary: text, ...(id === '' ? {} : { deliveryId: id.toLowerCase() }) },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(all, result.failure.code, 'incidents'));
      return;
    }
    setOpen(false);
    notify({ tone: 'success', text: t('done') });
    router.push(`/incidents/${result.body.id}`);
  }

  return (
    <>
      <Button disabled={types.length === 0} onClick={() => setOpen(true)}>
        {t('button')}
      </Button>
      <Dialog
        open={open}
        title={t('title')}
        onClose={() => setOpen(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              {all('incidents.action.cancel')}
            </Button>
            <Button loading={pending} onClick={() => void run()}>
              {t('save')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Select
            label={t('type')}
            value={type}
            onChange={(event) => setType(event.target.value as IncidentType)}
            options={types.map((value) => ({ value, label: all(`incidents.type.${value}`) }))}
          />
          <TextField
            label={t('delivery')}
            help={t('delivery-help')}
            value={deliveryId}
            error={wrong['delivery']}
            onChange={(event) => setDeliveryId(event.target.value)}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor={summaryId} className="text-sm font-medium text-fg">
              {t('summary')}
            </label>
            <textarea
              id={summaryId}
              rows={4}
              maxLength={SUMMARY_MAX * 2}
              value={summary}
              aria-invalid={wrong['summary'] ? true : undefined}
              aria-describedby={wrong['summary'] ? `${summaryId}-error` : undefined}
              onChange={(event) => setSummary(event.target.value)}
              className={`w-full rounded-md border bg-surface px-3 py-2 text-fg ${wrong['summary'] ? 'border-critical-solid' : 'border-line-input'}`}
            />
            {wrong['summary'] ? (
              <p id={`${summaryId}-error`} className="text-sm text-critical-fg">
                {wrong['summary']}
              </p>
            ) : null}
          </div>
          {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        </div>
      </Dialog>
    </>
  );
}
