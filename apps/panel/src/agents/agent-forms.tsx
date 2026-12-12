'use client';

import { Banner, Button, Dialog } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { rowName } from '../ops/row-name.ts';
import { formatInstant } from '../shared/format.ts';
import { MESSAGE_MAX } from './conversation.tsx';
import { DialogForm, type Checked } from './dialog-form.tsx';
import { bpsFromPercent, isCalendarDay } from './rate.ts';
import type { IssuedCode } from './types.ts';
import { useMarketTimeZone } from '../shared/market-zone.ts';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
/** E.164: a plus and 8 to 15 digits. */
export const PHONE = /^\+[1-9]\d{7,14}$/u;
/** A marketplace seller id: opaque, but printable and short. */
const SHOP_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;
const PERIOD = /^(\d{4})-(0[1-9]|1[0-2])$/u;

/** Hours a new code stays open; the API caps it again (Market `agents.codeMaxTtlHours`). */
export const CODE_EXPIRY_HOURS = ['24', '72', '168'] as const;

type Values = Readonly<Record<string, string>>;
const result = (errors: Record<string, string>, body: Record<string, unknown>): Checked =>
  Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, body };

/** A typed phone without spaces, brackets or dashes, when it is E.164; else null. */
export function phoneOf(typed: string): string | null {
  const phone = typed.trim().replace(/[\s()-]/gu, '');
  return PHONE.test(phone) ? phone : null;
}

/** Rate and an optional first day (empty = from now); the API refuses a day in the past. */
export function checkRate(
  values: Values,
  messages: { readonly rate: string; readonly day: string },
): Checked {
  const bps = bpsFromPercent(values.rate ?? '');
  const day = (values.effectiveFrom ?? '').trim();
  const errors: Record<string, string> = {};
  if (bps === null) errors.rate = messages.rate;
  if (day !== '' && !isCalendarDay(day)) errors.effectiveFrom = messages.day;
  return result(errors, { rateBps: bps, ...(day === '' ? {} : { effectiveFrom: day }) });
}

/** Set an agent's rate from now or a later day (protected agents.rate.set). */
export function SetRateButton({
  agentId,
  csrfToken,
}: {
  readonly agentId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('agents');
  return (
    <DialogForm
      copy={{
        button: t('rate.set.button'),
        title: t('rate.set.title'),
        intro: t('rate.set.intro'),
        action: t('rate.set.action'),
        cancel: t('cancel'),
        done: t('rate.set.done'),
      }}
      fields={[
        {
          kind: 'text',
          name: 'rate',
          label: t('rate.set.rate'),
          help: t('rate.set.rate-help'),
          inputMode: 'decimal',
          maxLength: 7,
        },
        {
          kind: 'date',
          name: 'effectiveFrom',
          label: t('rate.set.from'),
          help: t('rate.set.from-help'),
        },
      ]}
      path={`agents/admin/agents/${agentId}/rate`}
      check={(values) =>
        checkRate(values, { rate: t('rate.set.rate-invalid'), day: t('day-invalid') })
      }
      csrfToken={csrfToken}
      variant="primary"
    />
  );
}

export function checkReferral(
  values: Values,
  messages: { readonly shop: string; readonly day: string },
): Checked {
  const shopId = (values.shopId ?? '').trim();
  const day = (values.startsAt ?? '').trim();
  const errors: Record<string, string> = {};
  if (!SHOP_ID.test(shopId)) errors.shopId = messages.shop;
  if (day !== '' && !isCalendarDay(day)) errors.startsAt = messages.day;
  return result(errors, { shopId, ...(day === '' ? {} : { startsAt: day }) });
}

/** Link a shop the agent referred (protected agents.referral.manage). One agent per shop. */
export function AddReferralButton({
  agentId,
  csrfToken,
}: {
  readonly agentId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('agents');
  return (
    <DialogForm
      copy={{
        button: t('referral.add.button'),
        title: t('referral.add.title'),
        action: t('referral.add.action'),
        cancel: t('cancel'),
        done: t('referral.add.done'),
      }}
      fields={[
        {
          kind: 'text',
          name: 'shopId',
          label: t('referral.add.shop'),
          help: t('referral.add.shop-help'),
          maxLength: 64,
        },
        {
          kind: 'date',
          name: 'startsAt',
          label: t('referral.add.from'),
          help: t('referral.add.from-help'),
        },
      ]}
      path={`agents/admin/agents/${agentId}/referrals`}
      check={(values) =>
        checkReferral(values, { shop: t('referral.add.shop-invalid'), day: t('day-invalid') })
      }
      csrfToken={csrfToken}
    />
  );
}

/** Move a shop to another agent from now (agents.referral.manage, audited by the API). */
export function ReassignReferralButton({
  referralId,
  shopLabel,
  agents,
  csrfToken,
}: {
  readonly referralId: string;
  readonly shopLabel: string;
  /** The other active agents, id and name. */
  readonly agents: readonly { readonly agentId: string; readonly name: string }[];
  readonly csrfToken: string;
}) {
  const t = useTranslations('agents');
  const row = useTranslations();
  if (agents.length === 0) return null;
  return (
    <DialogForm
      copy={{
        button: t('referral.reassign.button'),
        name: rowName(row, t('referral.reassign.button'), shopLabel),
        title: t('referral.reassign.title', { shop: shopLabel }),
        intro: t('referral.reassign.intro'),
        action: t('referral.reassign.action'),
        cancel: t('cancel'),
        done: t('referral.reassign.done'),
      }}
      fields={[
        {
          kind: 'select',
          name: 'agentId',
          label: t('referral.reassign.to'),
          options: [
            { value: '', label: t('referral.reassign.pick') },
            ...agents.map((agent) => ({ value: agent.agentId, label: agent.name })),
          ],
        },
      ]}
      path={`agents/admin/referrals/${referralId}/reassign`}
      check={(values) => {
        const agentId = values.agentId ?? '';
        const errors: Record<string, string> = {};
        if (!agents.some((agent) => agent.agentId === agentId))
          errors.agentId = t('referral.reassign.pick-invalid');
        return result(errors, { agentId });
      }}
      csrfToken={csrfToken}
    />
  );
}

export function checkCode(
  values: Values,
  messages: { readonly contact: string; readonly rate: string },
): Checked {
  const contact = (values.contact ?? '').trim();
  const hours = values.expiresInHours ?? '';
  const typedRate = (values.rate ?? '').trim();
  const bps = typedRate === '' ? undefined : bpsFromPercent(typedRate);
  const errors: Record<string, string> = {};
  const phone = phoneOf(contact);
  const to = EMAIL.test(contact)
    ? { email: contact.toLowerCase() }
    : phone !== null
      ? { phone }
      : null;
  if (to === null) errors.contact = messages.contact;
  if (bps === null) errors.rate = messages.rate;
  return result(errors, {
    ...to,
    ...((CODE_EXPIRY_HOURS as readonly string[]).includes(hours)
      ? { expiresInHours: Number(hours) }
      : {}),
    ...(bps === undefined || bps === null ? {} : { rateBps: bps }),
  });
}

/**
 * Issue a verification code (protected agents.codes.issue) with the copy-once dialog: the code
 * lives only in this component's state while the dialog is open; never in the URL, storage, the
 * notice or a log. The API keeps only its hash, so it cannot be shown again.
 */
export function IssueCodeButton({ csrfToken }: { readonly csrfToken: string }) {
  const t = useTranslations('agents');
  const locale = useLocale();
  const timeZone = useMarketTimeZone();
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const [copied, setCopied] = useState(false);

  async function copy(code: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  const close = () => {
    setIssued(null);
    setCopied(false);
  };

  return (
    <>
      <DialogForm<IssuedCode>
        copy={{
          button: t('codes.issue.button'),
          title: t('codes.issue.title'),
          intro: t('codes.issue.intro'),
          action: t('codes.issue.action'),
          cancel: t('cancel'),
        }}
        fields={[
          {
            kind: 'text',
            name: 'contact',
            label: t('codes.issue.contact'),
            help: t('codes.issue.contact-help'),
            maxLength: 254,
          },
          {
            kind: 'select',
            name: 'expiresInHours',
            label: t('codes.issue.expiry'),
            initial: '72',
            options: CODE_EXPIRY_HOURS.map((hours) => ({
              value: hours,
              label: t(`codes.issue.expiry-${hours}`),
            })),
          },
          {
            kind: 'text',
            name: 'rate',
            label: t('codes.issue.rate'),
            help: t('codes.issue.rate-help'),
            inputMode: 'decimal',
            maxLength: 7,
          },
        ]}
        path="agents/admin/codes"
        check={(values) =>
          checkCode(values, {
            contact: t('codes.issue.contact-invalid'),
            rate: t('rate.set.rate-invalid'),
          })
        }
        csrfToken={csrfToken}
        onDone={(answer) => setIssued(answer)}
        variant="primary"
      />
      <Dialog
        open={issued !== null}
        title={t('codes.issued.title')}
        onClose={close}
        actions={<Button onClick={close}>{t('codes.issued.done')}</Button>}
      >
        {issued === null ? null : (
          <div className="flex flex-col gap-4">
            <Banner tone="attention">
              {t('codes.issued.body', { contact: issued.contactHint })}
            </Banner>
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium" id="issued-code-label">
                {t('codes.issued.label')}
              </span>
              <output
                aria-labelledby="issued-code-label"
                className="block select-all break-all rounded-md border border-line bg-muted p-3 font-mono text-lg tracking-widest"
                data-testid="issued-code"
              >
                {issued.code}
              </output>
              <p className="text-sm text-fg-muted">
                {t('codes.issued.expires', {
                  when: formatInstant(issued.expiresAt, locale, timeZone),
                })}
              </p>
            </div>
            <div>
              <Button variant="secondary" onClick={() => void copy(issued.code)}>
                {copied ? t('codes.issued.copied') : t('codes.issued.copy')}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}

/** Raise an issue flag on a thread (admin or agent); `base` is the population's route prefix. */
export function RaiseFlagButton({
  base,
  threadId,
  csrfToken,
}: {
  readonly base: 'agents/admin' | 'agents/me';
  readonly threadId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('agents');
  return (
    <DialogForm
      copy={{
        button: t('flags.raise.button'),
        title: t('flags.raise.title'),
        intro: t('flags.raise.intro'),
        action: t('flags.raise.action'),
        cancel: t('cancel'),
        done: t('flags.raise.done'),
      }}
      fields={[{ kind: 'text', name: 'title', label: t('flags.raise.label'), maxLength: 140 }]}
      path={`${base}/threads/${threadId}/flags`}
      check={(values) => {
        const title = (values.title ?? '').trim();
        return title === ''
          ? { ok: false, errors: { title: t('flags.raise.required') } }
          : { ok: true, body: { title } };
      }}
      csrfToken={csrfToken}
    />
  );
}

/** Resolves an issue flag, with an optional note the agent sees (1..1000 characters). */
export function ResolveFlagButton({
  flagId,
  title,
  csrfToken,
}: {
  readonly flagId: string;
  readonly title: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('agents');
  const row = useTranslations();
  return (
    <DialogForm
      copy={{
        button: t('flags.resolve.button'),
        name: rowName(row, t('flags.resolve.button'), title),
        title: t('flags.resolve.title'),
        intro: t('flags.resolve.intro'),
        action: t('flags.resolve.action'),
        cancel: t('cancel'),
        done: t('flags.resolve.done'),
      }}
      fields={[{ kind: 'textarea', name: 'note', label: t('flags.resolve.note'), maxLength: 1000 }]}
      path={`agents/admin/flags/${flagId}/resolve`}
      check={(values) => {
        const note = (values.note ?? '').trim();
        return { ok: true, body: note === '' ? {} : { note } };
      }}
      csrfToken={csrfToken}
    />
  );
}

export function checkThread(
  values: Values,
  messages: { readonly subject: string; readonly body: string },
): Checked {
  const subject = (values.subject ?? '').trim();
  const body = (values.body ?? '').trim();
  const shopId = (values.shopId ?? '').trim();
  const errors: Record<string, string> = {};
  if (subject === '') errors.subject = messages.subject;
  if (body === '') errors.body = messages.body;
  return result(errors, { subject, body, ...(shopId === '' ? {} : { shopId }) });
}

/**
 * Start a conversation: an admin with one agent (`agents/admin/agents/:id/threads`), or an agent
 * with the admins (`agents/me/threads`), optionally about one of the agent's shops.
 */
export function StartThreadButton({
  path,
  shops,
  csrfToken,
  variant = 'secondary',
}: {
  readonly path: string;
  /** The agent's shops to pick from; none hides the field. */
  readonly shops: readonly string[];
  readonly csrfToken: string;
  readonly variant?: 'primary' | 'secondary';
}) {
  const t = useTranslations('agents');
  return (
    <DialogForm
      copy={{
        button: t('threads.start.button'),
        title: t('threads.start.title'),
        action: t('threads.start.action'),
        cancel: t('cancel'),
        done: t('threads.start.done'),
      }}
      fields={[
        { kind: 'text', name: 'subject', label: t('threads.start.subject'), maxLength: 140 },
        ...(shops.length === 0
          ? []
          : [
              {
                kind: 'select' as const,
                name: 'shopId',
                label: t('threads.start.shop'),
                options: [
                  { value: '', label: t('threads.start.no-shop') },
                  ...shops.map((shop) => ({ value: shop, label: shop })),
                ],
              },
            ]),
        {
          kind: 'textarea',
          name: 'body',
          label: t('threads.start.body'),
          maxLength: MESSAGE_MAX,
        },
      ]}
      path={path}
      check={(values) =>
        checkThread(values, {
          subject: t('threads.start.subject-required'),
          body: t('messages.required'),
        })
      }
      csrfToken={csrfToken}
      variant={variant}
    />
  );
}

export function checkPeriod(values: Values, message: string): Checked {
  const period = (values.period ?? '').trim();
  return PERIOD.test(period)
    ? { ok: true, body: { period } }
    : { ok: false, errors: { period: message } };
}

/** Close a month into statements (protected agents.statement.settle); `last` is the default. */
export function ClosePeriodButton({
  lastMonth,
  csrfToken,
}: {
  /** The month before this one, YYYY-MM. */
  readonly lastMonth: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('agents');
  return (
    <DialogForm<{ readonly created: number }>
      copy={{
        button: t('statements.close.button'),
        title: t('statements.close.title'),
        intro: t('statements.close.intro'),
        action: t('statements.close.action'),
        cancel: t('cancel'),
        done: t('statements.close.done'),
      }}
      fields={[
        {
          kind: 'month',
          name: 'period',
          label: t('statements.close.period'),
          help: t('statements.close.period-help'),
          initial: lastMonth,
        },
      ]}
      path="agents/admin/statements/close"
      check={(values) => checkPeriod(values, t('statements.close.period-invalid'))}
      csrfToken={csrfToken}
    />
  );
}

/** Record that an approved statement was paid, with the payment's reference (protected). */
export function MarkPaidButton({
  statementId,
  periodLabel,
  csrfToken,
}: {
  readonly statementId: string;
  readonly periodLabel: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('agents');
  const row = useTranslations();
  return (
    <DialogForm
      copy={{
        button: t('statement.paid.button'),
        name: rowName(row, t('statement.paid.button'), periodLabel),
        title: t('statement.paid.title', { period: periodLabel }),
        intro: t('statement.paid.intro'),
        action: t('statement.paid.action'),
        cancel: t('cancel'),
        done: t('statement.paid.done'),
      }}
      fields={[
        {
          kind: 'text',
          name: 'paymentReference',
          label: t('statement.paid.reference'),
          help: t('statement.paid.reference-help'),
          maxLength: 120,
        },
      ]}
      path={`agents/admin/statements/${statementId}/mark-paid`}
      check={(values) => {
        const paymentReference = (values.paymentReference ?? '').trim();
        return paymentReference === ''
          ? { ok: false, errors: { paymentReference: t('statement.paid.reference-required') } }
          : { ok: true, body: { paymentReference } };
      }}
      csrfToken={csrfToken}
    />
  );
}
