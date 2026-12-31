'use client';

import { Banner, Button, CheckboxRow, Dialog, Select, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';
import { latitudeOf, longitudeOf, radiusOf } from './model.ts';

/** One command in a dialog: sends once, keeps the dialog open with the reason when refused. */
function useCommand(csrfToken: string) {
  const t = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function send(path: string, body: unknown, done: string): Promise<boolean> {
    if (inFlight.current) return false;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi('POST', path, body, csrfToken);
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(t, result.failure.code, 'safety'));
      return false;
    }
    setOpen(false);
    notify({ tone: 'success', text: done });
    router.refresh();
    return true;
  }

  return {
    open,
    pending,
    problem,
    send,
    show: () => {
      setProblem(null);
      setOpen(true);
    },
    close: () => setOpen(false),
  };
}

function CommandDialog({
  command,
  title,
  action,
  onSubmit,
  children,
}: {
  readonly command: ReturnType<typeof useCommand>;
  readonly title: string;
  readonly action: string;
  readonly onSubmit: () => void;
  readonly children: ReactNode;
}) {
  const t = useTranslations('safety');
  const formId = useId();
  return (
    <Dialog
      open={command.open}
      title={title}
      onClose={command.close}
      actions={
        <>
          <Button variant="secondary" onClick={command.close} disabled={command.pending}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={formId} loading={command.pending}>
            {action}
          </Button>
        </>
      }
    >
      <form
        method="post"
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {children}
        {command.problem === null ? null : <Banner tone="critical">{command.problem}</Banner>}
      </form>
    </Dialog>
  );
}

/** Closes an alert; the note saying what happened is required. */
export function ResolveButton({
  alertId,
  csrfToken,
}: {
  readonly alertId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('safety.resolve');
  const command = useCommand(csrfToken);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  return (
    <>
      <Button onClick={command.show}>{t('button')}</Button>
      <CommandDialog
        command={command}
        title={t('title')}
        action={t('action')}
        onSubmit={() => {
          if (note.trim() === '') {
            setError(t('required'));
            return;
          }
          void command.send(
            `safety/admin/alerts/${alertId}/resolve`,
            { note: note.trim() },
            t('done'),
          );
        }}
      >
        <TextField
          label={t('note')}
          help={t('help')}
          value={note}
          maxLength={500}
          error={error}
          onChange={(event) => {
            setNote(event.target.value);
            setError(undefined);
          }}
        />
      </CommandDialog>
    </>
  );
}

/** Reviews or dismisses a courier's report, and may flag the place for check-ins. */
export function ReviewReportButton({
  reportId,
  name,
  csrfToken,
}: {
  readonly reportId: string;
  /** The button's accessible name: every row shows the same label. */
  readonly name: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('safety.review');
  const command = useCommand(csrfToken);
  const [decision, setDecision] = useState<'reviewed' | 'dismissed'>('reviewed');
  const [flagPlace, setFlagPlace] = useState(false);
  const [note, setNote] = useState('');
  return (
    <>
      <Button variant="secondary" aria-label={name} onClick={command.show}>
        {t('button')}
      </Button>
      <CommandDialog
        command={command}
        title={t('title')}
        action={t('action')}
        onSubmit={() =>
          void command.send(
            `safety/admin/reports/${reportId}/review`,
            { decision, flagPlace, note: note.trim() === '' ? null : note.trim() },
            t('done'),
          )
        }
      >
        <Select
          label={t('decision')}
          value={decision}
          onChange={(event) => setDecision(event.target.value as 'reviewed' | 'dismissed')}
          options={[
            { value: 'reviewed', label: t('reviewed') },
            { value: 'dismissed', label: t('dismissed') },
          ]}
        />
        <CheckboxRow
          label={t('flag')}
          help={t('flag-help')}
          checked={flagPlace}
          onChange={(event) => setFlagPlace(event.target.checked)}
        />
        <TextField
          label={t('note')}
          optionalLabel={t('optional')}
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
        />
        <p className="text-sm text-fg-muted">{t('no-effect')}</p>
      </CommandDialog>
    </>
  );
}

type Shape = 'area' | 'circle';
type Field = 'area' | 'lat' | 'lng' | 'radius' | 'reason' | 'until';

/** Marks a service area or a circle unsafe until a local time of the Market. */
export function CreateZoneButton({
  areas,
  now,
  timeZone,
  csrfToken,
}: {
  /** The Market's service area codes; none offers the circle only. */
  readonly areas: readonly string[];
  /** Now in the Market's zone (`YYYY-MM-DDTHH:MM`). */
  readonly now: string;
  readonly timeZone: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('safety.zone-form');
  const command = useCommand(csrfToken);
  const [shape, setShape] = useState<Shape>(areas.length > 0 ? 'area' : 'circle');
  const [values, setValues] = useState<Readonly<Record<Field, string>>>({
    area: areas[0] ?? '',
    lat: '',
    lng: '',
    radius: '',
    reason: '',
    until: '',
  });
  const [errors, setErrors] = useState<Readonly<Partial<Record<Field, string>>>>({});
  const set = (field: Field) => (event: { target: { value: string } }) => {
    setValues({ ...values, [field]: event.target.value });
    setErrors({ ...errors, [field]: undefined });
  };

  function submit(): void {
    const bad: Partial<Record<Field, string>> = {};
    const lat = latitudeOf(values.lat);
    const lng = longitudeOf(values.lng);
    const radius = radiusOf(values.radius);
    if (shape === 'area' && values.area === '') bad.area = t('error.area');
    if (shape === 'circle') {
      if (lat === null) bad.lat = t('error.lat');
      if (lng === null) bad.lng = t('error.lng');
      if (radius === null) bad.radius = t('error.radius');
    }
    if (values.reason.trim() === '') bad.reason = t('error.reason');
    if (values.until === '' || values.until <= now) bad.until = t('error.until');
    setErrors(bad);
    if (Object.keys(bad).length > 0) return;
    void command.send(
      'safety/admin/zones',
      {
        ...(shape === 'area'
          ? { serviceAreaCode: values.area }
          : { center: { lat, lng }, radiusMetres: radius }),
        reason: values.reason.trim(),
        until: values.until,
      },
      t('done'),
    );
  }

  return (
    <>
      <Button onClick={command.show}>{t('button')}</Button>
      <CommandDialog command={command} title={t('title')} action={t('action')} onSubmit={submit}>
        <p>{t('body')}</p>
        {areas.length > 0 ? (
          <Select
            label={t('shape')}
            value={shape}
            onChange={(event) => {
              setShape(event.target.value as Shape);
              setErrors({});
            }}
            options={[
              { value: 'area', label: t('shape-area') },
              { value: 'circle', label: t('shape-circle') },
            ]}
          />
        ) : null}
        {shape === 'area' ? (
          <Select
            label={t('area')}
            value={values.area}
            error={errors.area}
            onChange={set('area')}
            options={areas.map((code) => ({ value: code, label: code }))}
          />
        ) : (
          <>
            <TextField
              label={t('lat')}
              help={t('point-help')}
              inputMode="text"
              value={values.lat}
              error={errors.lat}
              onChange={set('lat')}
            />
            <TextField
              label={t('lng')}
              inputMode="text"
              value={values.lng}
              error={errors.lng}
              onChange={set('lng')}
            />
            <TextField
              label={t('radius')}
              inputMode="numeric"
              value={values.radius}
              error={errors.radius}
              onChange={set('radius')}
            />
          </>
        )}
        <TextField
          label={t('reason')}
          help={t('reason-help')}
          maxLength={200}
          value={values.reason}
          error={errors.reason}
          onChange={set('reason')}
        />
        <TextField
          type="datetime-local"
          label={t('until')}
          help={t('until-help', { zone: timeZone })}
          min={now}
          value={values.until}
          error={errors.until}
          onChange={set('until')}
        />
      </CommandDialog>
    </>
  );
}
