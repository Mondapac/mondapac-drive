'use client';

import { Badge, Banner, Button, CARD_TABLE, Card } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { ProblemBanner } from '../auth/problem-banner.tsx';
import { problemText } from './problem.ts';

export const MAX_CSV_BYTES = 512 * 1024;

/** The columns of docs/merchant-portal/csv-import.md; the template is their header line. */
export const CSV_COLUMNS = [
  'externalReference',
  'displayReference',
  'pickupAddress',
  'pickupPostcode',
  'pickupContactName',
  'pickupContactPhone',
  'pickupNotes',
  'dropoffAddress',
  'dropoffPostcode',
  'dropoffContactName',
  'dropoffContactPhone',
  'dropoffNotes',
  'language',
  'weightGrams',
  'volumeLitres',
  'temperature',
  'vehicle',
  'windowStart',
  'windowEnd',
] as const;

/** Header only: an example row left in would be booked. */
function downloadTemplate(): void {
  const url = URL.createObjectURL(
    new Blob([`${CSV_COLUMNS.join(',')}\r\n`], { type: 'text/csv;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'deliveries-template.csv';
  link.click();
  URL.revokeObjectURL(url);
}

export interface ImportRow {
  readonly row: number;
  readonly ok: boolean;
  readonly deliveryId?: string;
  readonly externalReference?: string;
  readonly error?: string | { readonly code: string; readonly field?: string };
}

interface ImportAnswer {
  readonly importId?: string;
  readonly rows: readonly ImportRow[];
}

/** Choose a CSV file, check every row (dry run), then book the file. */
export function ImportPanel({
  maxRows,
  csrfToken,
}: {
  readonly maxRows: number | null;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const inputId = useId();
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [rows, setRows] = useState<readonly ImportRow[] | null>(null);
  const [booked, setBooked] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);

  async function choose(chosen: File | undefined) {
    setRows(null);
    setBooked(false);
    setProblem(null);
    setFile(null);
    if (chosen === undefined) return;
    if (chosen.size > MAX_CSV_BYTES) {
      setProblem(t('merchantPortal.import.too-large'));
      return;
    }
    setFile({ name: chosen.name, csv: await chosen.text() });
  }

  async function send(dryRun: boolean) {
    if (inFlight.current || file === null) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<ImportAnswer>(
      'POST',
      'merchant-portal/imports',
      { csv: file.csv, ...(dryRun ? { dryRun: true } : {}) },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(fileProblem(result.failure));
      if (result.failure.code === 'access.denied') router.refresh();
      return;
    }
    setRows(result.body.rows);
    setBooked(!dryRun);
  }

  /** A refused file names the column, row or limit (`csv.missing-column`, ...). */
  const fileProblem = (failure: ApiFailure) => {
    const key = `merchantPortal.error.${failure.code}`;
    if (!failure.code.startsWith('csv.') || !t.has(key)) return problemText(t, failure);
    const details = (failure.details ?? {}) as { column?: string; row?: number; max?: number };
    return t(key, {
      column: details.column ?? '',
      row: details.row ?? 0,
      max: details.max ?? 0,
    });
  };

  const errorText = (error: ImportRow['error']) => {
    if (error === undefined) return null;
    const code = typeof error === 'string' ? error : error.code;
    const key = `merchantPortal.error.${code}`;
    const text = t.has(key) ? t(key) : t('merchantPortal.import.row-error', { code });
    return typeof error === 'object' && error.field !== undefined
      ? `${error.field}: ${text}`
      : text;
  };
  const good = rows?.filter((row) => row.ok).length ?? 0;
  const bad = (rows?.length ?? 0) - good;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <p className="text-fg-secondary">{t('merchantPortal.import.columns')}</p>
        <div>
          <Button variant="secondary" onClick={downloadTemplate}>
            {t('merchantPortal.import.template')}
          </Button>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={inputId} className="text-sm font-medium">
            {t('merchantPortal.import.file')}
          </label>
          <input
            id={inputId}
            type="file"
            accept=".csv,text/csv"
            aria-describedby={`${inputId}-help`}
            onChange={(event) => void choose(event.target.files?.[0])}
            className="min-h-12 text-sm file:me-3 file:min-h-10 file:rounded-md file:border file:border-line-input file:bg-surface file:px-3 file:text-fg"
          />
          <p id={`${inputId}-help`} className="text-sm text-fg-muted">
            {maxRows === null
              ? t('merchantPortal.import.help')
              : t('merchantPortal.import.help-rows', { count: maxRows })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant={rows === null ? 'primary' : 'secondary'}
            disabled={file === null}
            loading={pending && rows === null}
            onClick={() => void send(true)}
          >
            {t('merchantPortal.import.check')}
          </Button>
          {rows !== null && !booked && good > 0 && bad === 0 ? (
            <Button loading={pending} onClick={() => void send(false)}>
              {t('merchantPortal.import.book', { count: good })}
            </Button>
          ) : null}
        </div>
      </Card>
      {problem === null ? null : <ProblemBanner message={problem} />}
      {rows === null ? null : (
        <>
          <div role="status">
            <Banner tone={bad === 0 ? 'info' : 'attention'}>
              {t(`merchantPortal.import.${booked ? 'booked' : 'checked'}`, { good, bad })}
            </Banner>
          </div>
          <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
            <table className={CARD_TABLE.table}>
              <caption className="sr-only">{t('merchantPortal.import.caption')}</caption>
              <thead className={CARD_TABLE.head}>
                <tr>
                  {(['row', 'reference', 'result'] as const).map((key) => (
                    <th key={key} scope="col" className="px-4 py-3 text-start font-medium">
                      {t(`merchantPortal.import.column.${key}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className={CARD_TABLE.body}>
                {rows.map((row) => (
                  <tr key={row.row} className={CARD_TABLE.row}>
                    <td className={CARD_TABLE.cell}>{row.row}</td>
                    <td className={`${CARD_TABLE.cell} break-all`}>
                      {row.deliveryId === undefined ? (
                        row.externalReference
                      ) : (
                        <Link
                          className="text-link underline"
                          href={`/merchant/deliveries/${row.deliveryId}`}
                        >
                          {row.externalReference}
                        </Link>
                      )}
                    </td>
                    <td className={CARD_TABLE.cell}>
                      <Badge tone={row.ok ? 'success' : 'critical'}>
                        {t(
                          `merchantPortal.import.${row.ok ? (booked ? 'row-booked' : 'row-ok') : 'row-failed'}`,
                        )}
                      </Badge>
                      {row.ok ? null : <span className="ms-2">{errorText(row.error)}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
