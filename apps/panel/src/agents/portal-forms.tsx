'use client';

import { Banner, Button, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { ProblemBanner } from '../auth/problem-banner.tsx';
import { useThrottle } from '../auth/use-throttle.ts';
import { phoneOf } from './agent-forms.tsx';

export type AgentSignInNotice = 'session-ended' | 'signed-out' | 'joined';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
/** A code as typed: spaces and dashes are for reading only. */
export const codeOf = (typed: string): string => typed.replace(/[\s-]/gu, '').toUpperCase();

/** The sentence for a failed portal call: the portal's own message, else the shared one. */
export function portalProblem(
  t: { (key: string, values?: Record<string, string | number>): string; has(key: string): boolean },
  failure: ApiFailure,
): string {
  if (failure.code === 'request.throttled') {
    const minutes = Math.max(1, Math.ceil((failure.details?.retryAfterSeconds ?? 60) / 60));
    return t('portal.error.request.throttled', { minutes });
  }
  const key = `portal.error.${failure.code}`;
  return t.has(key) ? t(key) : t('portal.error.unknown');
}

/** The agent's sign-in (no second factor for agents yet; package 56). */
export function AgentSignInForm({ notice }: { readonly notice: AgentSignInNotice | null }) {
  const t = useTranslations();
  const router = useRouter();
  const throttle = useThrottle();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    if (!EMAIL.test(email.trim()) || password === '') {
      setProblem(t('portal.sign-in.missing'));
      return;
    }
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi('POST', 'identity/agent/sign-in', {
      email: email.trim(),
      password,
    });
    inFlight.current = false;
    setPending(false);
    setPassword('');
    if (result.ok) {
      router.replace('/agent');
      router.refresh();
      return;
    }
    if (result.failure.code === 'request.throttled')
      throttle.start(result.failure.details?.retryAfterSeconds ?? 60);
    setProblem(portalProblem(t, result.failure));
  }

  return (
    <form
      method="post"
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-5"
    >
      {notice === null ? null : <Banner tone="info">{t(`portal.sign-in.notice.${notice}`)}</Banner>}
      {problem === null ? null : <ProblemBanner message={problem} />}
      <TextField
        label={t('identity.common.label.email')}
        type="email"
        name="email"
        autoComplete="username"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <TextField
        label={t('identity.common.label.password')}
        type="password"
        name="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        showLabel={t('identity.common.action.show-password')}
        hideLabel={t('identity.common.action.hide-password')}
      />
      <Button type="submit" block loading={pending} disabled={throttle.blocked}>
        {t('portal.sign-in.submit')}
      </Button>
      <Link href="/agent/join" className="text-sm text-link hover:underline">
        {t('portal.sign-in.join')}
      </Link>
    </form>
  );
}

export interface JoinValues {
  readonly code: string;
  readonly email: string;
  readonly phone: string;
  readonly displayName: string;
  readonly password: string;
}

/** Field errors of a join form (message keys under `portal.join`), empty when it may be sent. */
export function joinErrors(
  values: JoinValues,
  rules: { readonly min: number; readonly max: number },
): Readonly<Record<string, string>> {
  const errors: Record<string, string> = {};
  if (codeOf(values.code).length < 6) errors.code = 'code-invalid';
  if (!EMAIL.test(values.email.trim())) errors.email = 'email-invalid';
  if (values.phone.trim() !== '' && phoneOf(values.phone) === null) errors.phone = 'phone-invalid';
  if (values.displayName.trim() === '') errors.displayName = 'name-required';
  if (values.password.length < rules.min || values.password.length > rules.max)
    errors.password = 'password-length';
  return errors;
}

/**
 * Join with a verification code (anonymous `POST agents/join`): the code, the sign-in address,
 * the phone when the code went to a phone, a name and a password. It opens no session; a
 * joined agent goes to sign-in with a notice. The code is never put in the URL.
 */
export function JoinForm({
  passwordMin,
  passwordMax,
}: {
  readonly passwordMin: number;
  readonly passwordMax: number;
}) {
  const t = useTranslations();
  const router = useRouter();
  const throttle = useThrottle();
  const [values, setValues] = useState<JoinValues>({
    code: '',
    email: '',
    phone: '',
    displayName: '',
    password: '',
  });
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const field = (name: keyof JoinValues) => ({
    value: values[name],
    error:
      errors[name] === undefined
        ? undefined
        : t(`portal.join.${errors[name]}`, { min: passwordMin, max: passwordMax }),
    onChange: (event: { target: { value: string } }) => {
      setValues((now) => ({ ...now, [name]: event.target.value }));
      setErrors((now) => {
        const rest = { ...now };
        delete rest[name];
        return rest;
      });
    },
  });

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    const found = joinErrors(values, { min: passwordMin, max: passwordMax });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const phone = phoneOf(values.phone);
    const result = await callApi('POST', 'agents/join', {
      code: codeOf(values.code),
      email: values.email.trim(),
      ...(phone === null ? {} : { phone }),
      displayName: values.displayName.trim(),
      password: values.password,
    });
    inFlight.current = false;
    setPending(false);
    if (result.ok) {
      router.replace('/agent/sign-in?notice=joined');
      return;
    }
    setValues((now) => ({ ...now, password: '' }));
    if (result.failure.code === 'request.throttled')
      throttle.start(result.failure.details?.retryAfterSeconds ?? 60);
    setProblem(portalProblem(t, result.failure));
  }

  return (
    <form
      method="post"
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-5"
    >
      <p className="text-fg-secondary">{t('portal.join.intro')}</p>
      {problem === null ? null : <ProblemBanner message={problem} />}
      <TextField
        label={t('portal.join.code')}
        help={t('portal.join.code-help')}
        name="code"
        autoComplete="one-time-code"
        autoCapitalize="characters"
        maxLength={32}
        dir="ltr"
        {...field('code')}
      />
      <TextField
        label={t('identity.common.label.email')}
        help={t('portal.join.email-help')}
        type="email"
        name="email"
        autoComplete="username"
        {...field('email')}
      />
      <TextField
        label={t('portal.join.phone')}
        help={t('portal.join.phone-help')}
        type="tel"
        name="phone"
        autoComplete="tel"
        dir="ltr"
        {...field('phone')}
      />
      <TextField
        label={t('portal.join.name')}
        name="displayName"
        autoComplete="name"
        maxLength={80}
        {...field('displayName')}
      />
      <TextField
        label={t('identity.common.label.password')}
        help={t('portal.join.password-help', { min: passwordMin, max: passwordMax })}
        type="password"
        name="password"
        autoComplete="new-password"
        showLabel={t('identity.common.action.show-password')}
        hideLabel={t('identity.common.action.hide-password')}
        {...field('password')}
      />
      <Button type="submit" block loading={pending} disabled={throttle.blocked}>
        {t('portal.join.submit')}
      </Button>
      <Link href="/agent/sign-in" className="text-sm text-link hover:underline">
        {t('portal.join.have-account')}
      </Link>
    </form>
  );
}

/**
 * Redeem a code for a signed-in agent account that is not an agent yet (a join that stopped
 * half-way): `POST agents/me/redeem {code, phone?}`, then the portal reads itself again.
 */
export function RedeemForm({ csrfToken }: { readonly csrfToken: string }) {
  const t = useTranslations();
  const router = useRouter();
  const throttle = useThrottle();
  const [code, setCode] = useState('');
  const [phone, setPhone] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    const typedPhone = phoneOf(phone);
    if (codeOf(code).length < 6 || (phone.trim() !== '' && typedPhone === null)) {
      setProblem(t('portal.redeem.invalid'));
      return;
    }
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi(
      'POST',
      'agents/me/redeem',
      { code: codeOf(code), ...(typedPhone === null ? {} : { phone: typedPhone }) },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (result.ok) {
      router.refresh();
      return;
    }
    setCode('');
    if (result.failure.code === 'request.throttled')
      throttle.start(result.failure.details?.retryAfterSeconds ?? 60);
    setProblem(portalProblem(t, result.failure));
  }

  return (
    <form
      method="post"
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex max-w-md flex-col gap-5"
    >
      {problem === null ? null : <ProblemBanner message={problem} />}
      <TextField
        label={t('portal.join.code')}
        help={t('portal.join.code-help')}
        autoComplete="one-time-code"
        maxLength={32}
        dir="ltr"
        value={code}
        onChange={(event) => setCode(event.target.value)}
      />
      <TextField
        label={t('portal.join.phone')}
        help={t('portal.join.phone-help')}
        type="tel"
        autoComplete="tel"
        dir="ltr"
        value={phone}
        onChange={(event) => setPhone(event.target.value)}
      />
      <div>
        <Button type="submit" loading={pending} disabled={throttle.blocked}>
          {t('portal.redeem.submit')}
        </Button>
      </div>
    </form>
  );
}
