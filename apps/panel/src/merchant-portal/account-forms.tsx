'use client';

import { Banner, Button, Card, Dialog, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { SetupQr } from '../auth/setup-qr.tsx';
import { FormDialog } from './form-dialog.tsx';
import { PHONE } from './form-check.ts';
import { problemText } from './problem.ts';

/** Edit the business name and contact phone (owner): `PATCH merchant-portal/me/merchant`. */
export function BusinessDetailsButton({
  name,
  phone,
  csrfToken,
}: {
  readonly name: string;
  readonly phone: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('merchantPortal.account.business');
  return (
    <FormDialog
      button={t('edit')}
      title={t('edit-title')}
      action={t('save')}
      method="PATCH"
      path="merchant-portal/me/merchant"
      csrfToken={csrfToken}
      done={t('saved')}
      initial={{ name, phone }}
      check={(values) => {
        if (values.name.trim() === '') return { error: t('name-required') };
        const typed = values.phone.trim();
        if (typed !== '' && !PHONE.test(typed)) return { error: t('phone-invalid') };
        // An empty phone clears it.
        return { body: { name: values.name.trim(), contactPhone: typed } };
      }}
      fields={(values, set) => (
        <>
          <TextField
            label={t('name')}
            maxLength={100}
            value={values.name}
            onChange={(event) => set({ name: event.target.value })}
          />
          <TextField
            label={t('phone')}
            type="tel"
            dir="ltr"
            value={values.phone}
            onChange={(event) => set({ phone: event.target.value })}
          />
        </>
      )}
    />
  );
}

interface Enrolment {
  readonly otpauthUri: string;
  readonly secret: string;
}

/**
 * The second factor: enrol (QR code, key and setup link as text), confirm with a code, the
 * recovery codes once, and removal with a code. Secrets live in this component's memory only.
 */
export function SecondFactorCard({
  enrolled,
  required,
  csrfToken,
}: {
  readonly enrolled: boolean;
  readonly required: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  const [removing, setRemoving] = useState(false);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);

  async function send<T>(path: string, body: unknown): Promise<T | null> {
    if (inFlight.current) return null;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<T>(
      'POST',
      `identity/merchant-user/second-factor/${path}`,
      body,
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(problemText(t, result.failure));
      return null;
    }
    return result.body ?? ({} as T);
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (code.trim() === '') {
      setProblem(t('merchantPortal.sign-in.code-missing'));
      return;
    }
    const answer = await send<{ recoveryCodes: string[] }>('confirm', { code: code.trim() });
    setCode('');
    if (answer === null) return;
    setEnrolment(null);
    setCodes(answer.recoveryCodes);
  }

  async function remove(event: FormEvent) {
    event.preventDefault();
    const answer = await send('remove', { code: code.trim() });
    setCode('');
    if (answer === null) return;
    setRemoving(false);
    router.refresh();
  }

  const codeField = (
    <TextField
      label={t('merchantPortal.sign-in.code')}
      autoComplete="one-time-code"
      dir="ltr"
      maxLength={32}
      value={code}
      onChange={(event) => setCode(event.target.value)}
    />
  );

  return (
    <Card title={t('merchantPortal.account.second-factor.title')}>
      <p className="text-fg-secondary">
        {t(`merchantPortal.account.second-factor.${enrolled ? 'on' : 'off'}`)}
      </p>
      {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      {enrolled ? null : enrolment === null ? (
        <form
          method="post"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (password === '') {
              setProblem(t('merchantPortal.account.second-factor.password-missing'));
              return;
            }
            void send<Enrolment>('enrol', { password }).then((answer) => {
              setPassword('');
              setEnrolment(answer);
            });
          }}
          className="flex max-w-md flex-col gap-4"
        >
          <TextField
            label={t('merchantPortal.account.second-factor.password')}
            help={t('merchantPortal.account.second-factor.password-help')}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <div>
            <Button type="submit" loading={pending}>
              {t('merchantPortal.account.second-factor.set-up')}
            </Button>
          </div>
        </form>
      ) : (
        <form
          method="post"
          noValidate
          onSubmit={(event) => void confirm(event)}
          className="flex max-w-md flex-col gap-4"
        >
          <SetupQr
            uri={enrolment.otpauthUri}
            label={t('merchantPortal.account.second-factor.qr')}
            intro={t('merchantPortal.account.second-factor.scan')}
            fallback={t('merchantPortal.account.second-factor.manual')}
          />
          <dl className="flex flex-col gap-2 text-sm">
            <dt className="font-medium">{t('merchantPortal.account.second-factor.key')}</dt>
            <dd className="select-all break-all font-mono" data-testid="totp-secret">
              {enrolment.secret}
            </dd>
            <dt className="font-medium">{t('merchantPortal.account.second-factor.link')}</dt>
            <dd className="select-all break-all font-mono">{enrolment.otpauthUri}</dd>
          </dl>
          {codeField}
          <div>
            <Button type="submit" loading={pending}>
              {t('merchantPortal.account.second-factor.confirm')}
            </Button>
          </div>
        </form>
      )}
      {!enrolled || required ? null : removing ? (
        <form
          method="post"
          noValidate
          onSubmit={(event) => void remove(event)}
          className="flex max-w-md flex-col gap-4"
        >
          {codeField}
          <div className="flex gap-2">
            <Button type="submit" variant="destructive" loading={pending}>
              {t('merchantPortal.account.second-factor.remove')}
            </Button>
            <Button variant="secondary" onClick={() => setRemoving(false)}>
              {t('ops.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <div>
          <Button variant="secondary" onClick={() => setRemoving(true)}>
            {t('merchantPortal.account.second-factor.turn-off')}
          </Button>
        </div>
      )}
      <Dialog
        open={codes !== null}
        title={t('merchantPortal.account.second-factor.codes-title')}
        // Closing is the button only: the codes are never shown again.
        onClose={() => undefined}
        actions={
          <Button
            onClick={() => {
              setCodes(null);
              router.refresh();
            }}
          >
            {t('merchantPortal.account.second-factor.codes-done')}
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <Banner tone="attention">{t('merchantPortal.account.second-factor.codes-body')}</Banner>
          <ul className="grid select-all grid-cols-2 gap-2 font-mono text-sm">
            {(codes ?? []).map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </Dialog>
    </Card>
  );
}
