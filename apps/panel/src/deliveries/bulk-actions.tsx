'use client';

import { Banner, Button, LinkButton, Select } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useNotice } from '../ops/notice.tsx';
import { BULK_FORM_ID } from './columns.ts';

/** The most deliveries one bulk action takes: one page of the list. */
export const MAX_BULK = 100;

interface Picked {
  readonly id: string;
  readonly vehicle: string;
}

/** The ticked rows of the list, in page order. */
function pickedRows(form: HTMLFormElement | null): Picked[] {
  if (form === null) return [];
  return [...form.elements]
    .filter(
      (element): element is HTMLInputElement =>
        element instanceof HTMLInputElement && element.name === 'pick' && element.checked,
    )
    .map((input) => ({ id: input.value, vehicle: input.dataset['vehicle'] ?? '' }));
}

/** The export link of the ticked rows: the list's own export, narrowed to them. */
export function selectedExportHref(exportHref: string, ids: readonly string[]): string {
  const joiner = exportHref.includes('?') ? '&' : '?';
  return `${exportHref}${joiner}ids=${ids.slice(0, MAX_BULK).join(',')}`;
}

export type BulkOutcome = {
  readonly done: number;
  readonly skipped: number;
  readonly failed: number;
};

/**
 * The bulk actions of the delivery list (owner decision 2026-12-16): assign the ticked
 * deliveries to one courier, offer them again, or export them. No bulk cancel: a cancel stays one
 * delivery at a time, with its reason. Each delivery is one call of the same audited API as its
 * own page; a delivery the API refuses (already delivered, not exhausted) is counted and left.
 */
export function BulkActions({
  couriers,
  canAssign,
  exportHref,
  csrfToken,
}: {
  readonly couriers: readonly { readonly accountId: string; readonly name: string }[];
  /** The session holds `dispatch.job.assign`: assign and offer again show. */
  readonly canAssign: boolean;
  readonly exportHref: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('deliveries.bulk');
  const router = useRouter();
  const notify = useNotice();
  const formRef = useRef<HTMLFormElement>(null);
  const [picked, setPicked] = useState<readonly Picked[]>([]);
  const [courierId, setCourierId] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    const form = formRef.current;
    const update = () => setPicked(pickedRows(form));
    const onChange = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLInputElement && target.form === form) update();
    };
    document.addEventListener('change', onChange);
    update();
    return () => document.removeEventListener('change', onChange);
  }, []);

  function tickAll(on: boolean): void {
    const form = formRef.current;
    if (form === null) return;
    for (const element of form.elements) {
      if (element instanceof HTMLInputElement && element.name === 'pick') element.checked = on;
    }
    setPicked(pickedRows(form));
  }

  async function run(
    action: 'assign' | 'redispatch',
    body: (row: Picked) => Record<string, string>,
  ): Promise<void> {
    if (inFlight.current || picked.length === 0) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const outcome = { done: 0, skipped: 0, failed: 0 };
    // One at a time: the API audits each, and a dispatcher's page is at most 100 rows.
    for (const row of picked.slice(0, MAX_BULK)) {
      const result = await callApi(
        'POST',
        `dispatch/admin/deliveries/${row.id}/${action}`,
        body(row),
        csrfToken,
      );
      if (result.ok) outcome.done += 1;
      else if (result.failure.status === 409 || result.failure.status === 404) outcome.skipped += 1;
      else outcome.failed += 1;
    }
    inFlight.current = false;
    setPending(false);
    const text = t(`outcome.${action}`, outcome);
    if (outcome.failed > 0) setProblem(text);
    else notify({ tone: 'success', text });
    tickAll(false);
    router.refresh();
  }

  const count = picked.length;
  return (
    <form
      id={BULK_FORM_ID}
      method="post"
      ref={formRef}
      onSubmit={(event) => event.preventDefault()}
      className="mb-3 flex flex-col gap-3 rounded-lg border border-line bg-surface p-3"
      aria-label={t('label')}
    >
      <div className="flex flex-wrap items-end gap-3">
        <p className="me-auto min-h-12 content-center font-medium" aria-live="polite">
          {count === 0 ? t('none') : t('count', { count })}
        </p>
        <Button type="button" variant="secondary" onClick={() => tickAll(true)}>
          {t('all')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={count === 0}
          onClick={() => tickAll(false)}
        >
          {t('clear')}
        </Button>
      </div>
      {count === 0 ? null : (
        <div className="flex flex-wrap items-end gap-3">
          {canAssign ? (
            <>
              <Select
                label={t('courier')}
                placeholder={t('pick-courier')}
                value={courierId}
                disabled={pending}
                onChange={(event) => setCourierId(event.target.value)}
                options={couriers.map((row) => ({ value: row.accountId, label: row.name }))}
              />
              <Button
                type="button"
                loading={pending}
                disabled={courierId === ''}
                onClick={() => void run('assign', (row) => ({ courierId, vehicle: row.vehicle }))}
              >
                {t('assign', { count })}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={pending}
                onClick={() => void run('redispatch', () => ({}))}
              >
                {t('redispatch', { count })}
              </Button>
            </>
          ) : null}
          <LinkButton
            variant="secondary"
            href={selectedExportHref(
              exportHref,
              picked.map((row) => row.id),
            )}
            download
          >
            {t('export', { count })}
          </LinkButton>
        </div>
      )}
      {problem === null ? null : <Banner tone="critical" title={problem} />}
    </form>
  );
}
