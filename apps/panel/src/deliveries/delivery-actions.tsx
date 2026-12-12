'use client';

import { Banner, Button, Dialog, Menu, Select, TextField, type MenuItem } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';
import type { DeliveryStatus } from '../ops/types.ts';
import { BEFORE_PICKUP, CREDIT_SHARES, FAILURE_REASONS, REBOOKABLE } from './types.ts';

/** The commands of the actions menu (package 64). */
type ActionId = 'edit' | 'fail' | 'reattempt' | 'return' | 'again' | 'credit';

/** What the actions menu needs to know of the delivery and the session. */
export interface DeliveryActionsProps {
  readonly deliveryId: string;
  /** "#1042": the menu's and the dialogs' name for the delivery. */
  readonly label: string;
  readonly status: DeliveryStatus;
  readonly version: number;
  readonly dropoff: {
    readonly contactName: string;
    readonly contactPhone: string;
    readonly notes?: string;
  };
  /** The parcel paid a cold-chain fee: the credit may be for that fee only. */
  readonly coldChain: boolean;
  readonly canManage: boolean;
  readonly canCredit: boolean;
  readonly csrfToken: string;
}

/** Which commands the delivery's status allows; each is a hint, the API checks again. */
export function availableActions(
  status: DeliveryStatus,
  canManage: boolean,
  canCredit: boolean,
): ActionId[] {
  const ids: ActionId[] = [];
  if (canManage) {
    if (BEFORE_PICKUP.has(status)) ids.push('edit');
    if (status === 'PICKED_UP' || status === 'AT_DROPOFF') ids.push('fail');
    if (status === 'DELIVERY_FAILED') ids.push('reattempt', 'return');
    if (REBOOKABLE.has(status)) ids.push('again');
  }
  if (canCredit) ids.push('credit');
  return ids;
}

const PHONE = /^\+?[0-9 ]{6,20}$/;

/**
 * The Actions menu of a delivery's page: edit the drop-off before pickup, mark failed at the
 * door, send the courier again or start the return after a failure, book a copy, and ask for a
 * credit note. Each opens a dialog; the outcome goes to the page's notice and the page is read
 * again. Every step is audited by the API and shows on the timeline.
 */
export function DeliveryActions(props: DeliveryActionsProps) {
  const t = useTranslations('deliveries.actions');
  const root = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const [open, setOpen] = useState<ActionId | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  const ids = availableActions(props.status, props.canManage, props.canCredit);
  if (ids.length === 0) return null;
  const base = `delivery/admin/deliveries/${props.deliveryId}`;

  async function send(path: string, body: object, done: (answer: unknown) => string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<unknown>('POST', `${base}/${path}`, body, props.csrfToken);
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(root, result.failure.code, 'deliveries'));
      return;
    }
    setOpen(null);
    notify({ tone: 'success', text: done(result.body) });
    router.refresh();
  }

  const items: MenuItem[] = ids.map((id) => ({
    id,
    label: t(`${id}.menu`),
    ...(id === 'fail' ? { tone: 'critical' as const } : {}),
    onSelect: () => {
      setProblem(null);
      setOpen(id);
    },
  }));
  const close = () => setOpen(null);
  const shared = { pending, problem, close, t };
  return (
    <>
      <Menu label={t('label', { delivery: props.label })} items={items} />
      {open === 'edit' ? (
        <EditDropoff
          {...shared}
          dropoff={props.dropoff}
          onSubmit={(body) =>
            void send('dropoff', { ...body, expectedVersion: props.version }, () => t('edit.done'))
          }
        />
      ) : null}
      {open === 'fail' ? (
        <MarkFailed
          {...shared}
          label={props.label}
          onSubmit={(body) => void send('fail', body, () => t('fail.done'))}
        />
      ) : null}
      {open === 'reattempt' || open === 'return' ? (
        <ActionDialog
          {...shared}
          id={open}
          title={t(`${open}.title`, { delivery: props.label })}
          action={t(`${open}.action`)}
          onSubmit={() => void send(open, {}, () => t(`${open}.done`))}
        >
          <p>{t(`${open}.body`)}</p>
        </ActionDialog>
      ) : null}
      {open === 'again' ? (
        <ActionDialog
          {...shared}
          id="again"
          title={t('again.title', { delivery: props.label })}
          action={t('again.action')}
          onSubmit={() =>
            void send('book-again', {}, (answer) => {
              const number = (answer as { number?: unknown } | null)?.number;
              return typeof number === 'number'
                ? t('again.done', { delivery: `#${number}` })
                : t('again.done-plain');
            })
          }
        >
          <p>{t('again.body')}</p>
        </ActionDialog>
      ) : null}
      {open === 'credit' ? (
        <RequestCredit
          {...shared}
          coldChain={props.coldChain}
          onSubmit={(body) => void send('credit-requests', body, () => t('credit.done'))}
        />
      ) : null}
    </>
  );
}

type Translate = ReturnType<typeof useTranslations<'deliveries.actions'>>;

interface DialogShared {
  readonly pending: boolean;
  readonly problem: string | null;
  readonly close: () => void;
  readonly t: Translate;
}

/** One action's dialog: a form whose submit button is the dialog's primary action. */
function ActionDialog({
  id,
  title,
  action,
  tone = 'primary',
  pending,
  problem,
  close,
  t,
  onSubmit,
  children,
}: DialogShared & {
  readonly id: string;
  readonly title: string;
  readonly action: string;
  readonly tone?: 'primary' | 'destructive';
  readonly onSubmit: () => void;
  readonly children: ReactNode;
}) {
  const formId = `delivery-action-${id}`;
  return (
    <Dialog
      open
      title={title}
      onClose={close}
      actions={
        <>
          <Button variant="secondary" onClick={close} disabled={pending}>
            {t('keep')}
          </Button>
          <Button variant={tone} type="submit" form={formId} loading={pending}>
            {action}
          </Button>
        </>
      }
    >
      <form
        method="post"
        id={formId}
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        {children}
      </form>
    </Dialog>
  );
}

function EditDropoff({
  dropoff,
  onSubmit,
  ...shared
}: DialogShared & {
  readonly dropoff: DeliveryActionsProps['dropoff'];
  readonly onSubmit: (body: object) => void;
}) {
  const { t } = shared;
  const [name, setName] = useState(dropoff.contactName);
  const [phone, setPhone] = useState(dropoff.contactPhone);
  const [notes, setNotes] = useState(dropoff.notes ?? '');
  const [errors, setErrors] = useState<{ name?: string; phone?: string; form?: string }>({});
  return (
    <ActionDialog
      {...shared}
      id="edit"
      title={t('edit.title')}
      action={t('edit.action')}
      onSubmit={() => {
        const body: Record<string, string> = {};
        if (name.trim() !== dropoff.contactName) body['contactName'] = name.trim();
        if (phone.trim() !== dropoff.contactPhone) body['contactPhone'] = phone.trim();
        if (notes.trim() !== (dropoff.notes ?? '')) body['notes'] = notes.trim();
        const next = {
          ...(name.trim() === '' ? { name: t('edit.name-required') } : {}),
          ...(PHONE.test(phone.trim()) ? {} : { phone: t('edit.phone-invalid') }),
          ...(Object.keys(body).length === 0 ? { form: t('edit.nothing') } : {}),
        };
        setErrors(next);
        if (Object.keys(next).length === 0) onSubmit(body);
      }}
    >
      <p>{t('edit.body')}</p>
      {errors.form === undefined ? null : <Banner tone="attention">{errors.form}</Banner>}
      <TextField
        label={t('edit.name')}
        value={name}
        maxLength={120}
        autoComplete="off"
        error={errors.name}
        onChange={(event) => setName(event.target.value)}
      />
      <TextField
        label={t('edit.phone')}
        type="tel"
        value={phone}
        maxLength={20}
        autoComplete="off"
        error={errors.phone}
        onChange={(event) => setPhone(event.target.value)}
      />
      <TextField
        label={t('edit.notes')}
        help={t('edit.notes-help')}
        value={notes}
        maxLength={500}
        autoComplete="off"
        onChange={(event) => setNotes(event.target.value)}
      />
    </ActionDialog>
  );
}

function MarkFailed({
  label,
  onSubmit,
  ...shared
}: DialogShared & { readonly label: string; readonly onSubmit: (body: object) => void }) {
  const { t } = shared;
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  return (
    <ActionDialog
      {...shared}
      id="fail"
      tone="destructive"
      title={t('fail.title', { delivery: label })}
      action={t('fail.action')}
      onSubmit={() => {
        if (reason === '') {
          setError(t('fail.reason-required'));
          return;
        }
        onSubmit({ reason, ...(note.trim() === '' ? {} : { note: note.trim() }) });
      }}
    >
      <p>{t('fail.body')}</p>
      <Select
        label={t('fail.reason')}
        placeholder={t('fail.choose-reason')}
        value={reason}
        error={error}
        options={FAILURE_REASONS.map((value) => ({ value, label: t(`fail.reasons.${value}`) }))}
        onChange={(event) => {
          setReason(event.target.value);
          setError(undefined);
        }}
      />
      <TextField
        label={t('fail.note')}
        help={t('note-help')}
        value={note}
        maxLength={300}
        autoComplete="off"
        onChange={(event) => setNote(event.target.value)}
      />
    </ActionDialog>
  );
}

function RequestCredit({
  coldChain,
  onSubmit,
  ...shared
}: DialogShared & { readonly coldChain: boolean; readonly onSubmit: (body: object) => void }) {
  const { t } = shared;
  const [share, setShare] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const shares = CREDIT_SHARES.filter((value) => value !== 'cold-chain' || coldChain);
  return (
    <ActionDialog
      {...shared}
      id="credit"
      title={t('credit.title')}
      action={t('credit.action')}
      onSubmit={() => {
        if (share === '') {
          setError(t('credit.share-required'));
          return;
        }
        onSubmit({ share, ...(note.trim() === '' ? {} : { note: note.trim() }) });
      }}
    >
      <p>{t('credit.body')}</p>
      <Select
        label={t('credit.share')}
        placeholder={t('credit.choose-share')}
        value={share}
        error={error}
        options={shares.map((value) => ({ value, label: t(`credit.shares.${value}`) }))}
        onChange={(event) => {
          setShare(event.target.value);
          setError(undefined);
        }}
      />
      <TextField
        label={t('credit.note')}
        help={t('note-help')}
        value={note}
        maxLength={300}
        autoComplete="off"
        onChange={(event) => setNote(event.target.value)}
      />
    </ActionDialog>
  );
}
