'use client';

import { Banner, Button, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { useLinkToken } from '../auth/link-token.ts';
import { ProblemBanner } from '../auth/problem-banner.tsx';
import { useThrottle } from '../auth/use-throttle.ts';
import { EMAIL, PHONE } from './form-check.ts';
import { problemText } from './problem.ts';
import type { PublicConfig } from './types.ts';

export type SignInNotice =
  'session-ended' | 'signed-out' | 'password-changed' | 'account-ready' | 'verified' | 'joined';

type Errors = Readonly<Record<string, string>>;

const LINK = 'self-start text-sm text-link hover:underline';

/** One in-flight call with its problem sentence and the wait of a throttled answer. */
function useCall() {
  const t = useTranslations();
  const throttle = useThrottle();
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  async function run<T>(path: string, body: unknown, csrfToken?: string) {
    if (inFlight.current) return null;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<T>('POST', path, body, csrfToken);
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      if (result.failure.code === 'request.throttled')
        throttle.start(result.failure.details?.retryAfterSeconds ?? 60);
      setProblem(problemText(t, result.failure));
    }
    return result;
  }
  return { run, problem, setProblem, pending, blocked: throttle.blocked };
}

function Form({
  onSubmit,
  children,
}: {
  readonly onSubmit: () => void;
  readonly children: ReactNode;
}) {
  return (
    <form
      method="post"
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  );
}

function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  help,
  error,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly autoComplete: 'current-password' | 'new-password';
  readonly help?: string;
  readonly error?: string | undefined;
}) {
  const t = useTranslations('identity.common.action');
  return (
    <TextField
      label={label}
      help={help}
      error={error}
      type="password"
      name="password"
      autoComplete={autoComplete}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      showLabel={t('show-password')}
      hideLabel={t('hide-password')}
    />
  );
}

/** Sign-in, then the code step when the account has a second factor. */
export function SignInForm({
  notice,
  signUpOpen,
}: {
  readonly notice: SignInNotice | null;
  readonly signUpOpen: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const call = useCall();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // The challenge id lives in memory only: never in the URL or in browser storage.
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');

  const done = () => {
    router.replace('/merchant');
    router.refresh();
  };

  async function signIn() {
    if (!EMAIL.test(email.trim()) || password === '') {
      call.setProblem(t('merchantPortal.sign-in.missing'));
      return;
    }
    const result = await call.run<{ code: string; challengeId?: string }>(
      'identity/merchant-user/sign-in',
      { email: email.trim(), password },
    );
    if (result === null) return;
    setPassword('');
    if (!result.ok) return;
    if (result.body.code === 'second-factor-required') {
      setChallenge(result.body.challengeId ?? null);
      return;
    }
    done();
  }

  async function verify() {
    if (code.trim() === '') {
      call.setProblem(t('merchantPortal.sign-in.code-missing'));
      return;
    }
    const result = await call.run('identity/merchant-user/sign-in/second-factor', {
      challengeId: challenge,
      code: code.trim(),
    });
    if (result === null) return;
    setCode('');
    if (result.ok) done();
    else if (result.failure.code === 'second-factor.challenge-ended') setChallenge(null);
  }

  if (challenge !== null) {
    return (
      <Form onSubmit={() => void verify()}>
        <h2 className="text-lg font-semibold">{t('merchantPortal.sign-in.code-title')}</h2>
        {call.problem === null ? null : <ProblemBanner message={call.problem} />}
        <TextField
          label={t('merchantPortal.sign-in.code')}
          help={t('merchantPortal.sign-in.code-help')}
          name="code"
          autoComplete="one-time-code"
          autoFocus
          dir="ltr"
          maxLength={32}
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
        <Button type="submit" block loading={call.pending} disabled={call.blocked}>
          {t('merchantPortal.sign-in.verify')}
        </Button>
        <button type="button" className={LINK} onClick={() => setChallenge(null)}>
          {t('identity.common.action.back-to-sign-in')}
        </button>
      </Form>
    );
  }
  return (
    <Form onSubmit={() => void signIn()}>
      {notice === null ? null : (
        <Banner tone="info">{t(`merchantPortal.sign-in.notice.${notice}`)}</Banner>
      )}
      {call.problem === null ? null : <ProblemBanner message={call.problem} />}
      <TextField
        label={t('identity.common.label.email')}
        type="email"
        name="email"
        autoComplete="username"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <PasswordField
        label={t('identity.common.label.password')}
        autoComplete="current-password"
        value={password}
        onChange={setPassword}
      />
      <Button type="submit" block loading={call.pending} disabled={call.blocked}>
        {t('merchantPortal.sign-in.submit')}
      </Button>
      <Link href="/merchant/forgot-password" className={LINK}>
        {t('merchantPortal.sign-in.forgot')}
      </Link>
      {signUpOpen ? (
        <Link href="/merchant/sign-up" className={LINK}>
          {t('merchantPortal.sign-in.sign-up')}
        </Link>
      ) : null}
    </Form>
  );
}

export interface SignUpValues {
  readonly businessName: string;
  readonly businessNumber: string;
  readonly displayName: string;
  readonly email: string;
  readonly phone: string;
  readonly password: string;
}

/** Field errors of the sign-up form (keys under `merchantPortal.sign-up`). */
export function signUpErrors(
  values: SignUpValues,
  rules: { readonly min: number; readonly max: number; readonly numberRequired: boolean },
): Errors {
  const errors: Record<string, string> = {};
  if (values.businessName.trim() === '') errors.businessName = 'name-required';
  if (rules.numberRequired && values.businessNumber.trim() === '')
    errors.businessNumber = 'number-required';
  if (values.displayName.trim() === '') errors.displayName = 'your-name-required';
  if (!EMAIL.test(values.email.trim())) errors.email = 'email-invalid';
  if (values.phone.trim() !== '' && !PHONE.test(values.phone.trim()))
    errors.phone = 'phone-invalid';
  if (values.password.length < rules.min || values.password.length > rules.max)
    errors.password = 'password-length';
  return errors;
}

/** The API's refused fields as this form's error keys, shown under their inputs. */
export function fieldErrorsOf(failure: ApiFailure): Errors {
  const byPath: Readonly<Record<string, string>> = {
    businessName: 'name-required',
    businessNumber: 'number-invalid',
    displayName: 'your-name-required',
    email: 'email-invalid',
    phone: 'phone-invalid',
    password: 'password-length',
  };
  return Object.fromEntries(
    (failure.details?.fields ?? []).flatMap(({ path }) => {
      const key = byPath[path];
      return key === undefined ? [] : [[path, key]];
    }),
  );
}

export function SignUpForm({
  config,
  passwordMin,
  passwordMax,
}: {
  readonly config: PublicConfig;
  readonly passwordMin: number;
  readonly passwordMax: number;
}) {
  const t = useTranslations();
  const call = useCall();
  const [sent, setSent] = useState(false);
  const [values, setValues] = useState<SignUpValues>({
    businessName: '',
    businessNumber: '',
    displayName: '',
    email: '',
    phone: '',
    password: '',
  });
  const [errors, setErrors] = useState<Errors>({});
  const { kind, required } = config.businessNumber;
  const showNumber = kind !== 'none' || required;
  const errorOf = (name: keyof SignUpValues) =>
    errors[name] === undefined
      ? undefined
      : t(`merchantPortal.sign-up.${errors[name]}`, { min: passwordMin, max: passwordMax });
  const set = (name: keyof SignUpValues) => (value: string) => {
    setValues((now) => ({ ...now, [name]: value }));
    setErrors((now) => Object.fromEntries(Object.entries(now).filter(([key]) => key !== name)));
  };
  const field = (name: keyof SignUpValues) => ({
    name,
    value: values[name],
    error: errorOf(name),
    onChange: (event: { target: { value: string } }) => set(name)(event.target.value),
  });

  async function submit() {
    const found = signUpErrors(values, {
      min: passwordMin,
      max: passwordMax,
      numberRequired: required,
    });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const result = await call.run('merchant-portal/public/sign-up', {
      businessName: values.businessName.trim(),
      ...(showNumber && values.businessNumber.trim() !== ''
        ? { businessNumber: values.businessNumber.replace(/\s/gu, '') }
        : {}),
      displayName: values.displayName.trim(),
      email: values.email.trim(),
      password: values.password,
      ...(values.phone.trim() === '' ? {} : { phone: values.phone.trim() }),
    });
    if (result === null) return;
    set('password')('');
    if (result.ok) setSent(true);
    else setErrors(fieldErrorsOf(result.failure));
  }

  if (sent) {
    return (
      <div role="status" className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t('merchantPortal.sign-up.sent-title')}</h2>
        <p className="text-fg-secondary">
          {t('merchantPortal.sign-up.sent-body', { email: values.email.trim() })}
        </p>
        <Link href="/merchant/sign-in" className={LINK}>
          {t('identity.common.action.back-to-sign-in')}
        </Link>
      </div>
    );
  }
  return (
    <Form onSubmit={() => void submit()}>
      {config.signUpMode === 'approval' ? (
        <p className="text-fg-secondary">{t('merchantPortal.sign-up.approval')}</p>
      ) : null}
      {call.problem === null ? null : <ProblemBanner message={call.problem} />}
      <TextField
        label={t('merchantPortal.sign-up.business-name')}
        autoComplete="organization"
        maxLength={100}
        {...field('businessName')}
      />
      {showNumber ? (
        <TextField
          label={t(`merchantPortal.business-number.${kind}`)}
          inputMode="numeric"
          dir="ltr"
          maxLength={32}
          {...field('businessNumber')}
        />
      ) : null}
      <TextField
        label={t('merchantPortal.sign-up.your-name')}
        autoComplete="name"
        maxLength={100}
        {...field('displayName')}
      />
      <TextField
        label={t('identity.common.label.email')}
        type="email"
        autoComplete="username"
        {...field('email')}
      />
      <TextField
        label={t('merchantPortal.sign-up.phone')}
        type="tel"
        autoComplete="tel"
        dir="ltr"
        {...field('phone')}
      />
      <PasswordField
        label={t('identity.common.label.password')}
        help={t('identity.common.help.password', { min: passwordMin, max: passwordMax })}
        autoComplete="new-password"
        value={values.password}
        error={errorOf('password')}
        onChange={set('password')}
      />
      <Button type="submit" block loading={call.pending} disabled={call.blocked}>
        {t('merchantPortal.sign-up.submit')}
      </Button>
      <Link href="/merchant/sign-in" className={LINK}>
        {t('merchantPortal.sign-up.have-account')}
      </Link>
    </Form>
  );
}

/** The state of a link page: checking the fragment, no token, or the form. */
function useToken() {
  const t = useTranslations();
  const link = useLinkToken();
  const fallback =
    link.state === 'checking' ? (
      <p role="status" className="text-fg-muted">
        {t('merchantPortal.link.checking')}
      </p>
    ) : link.state === 'missing' ? (
      <div className="flex flex-col gap-3">
        <Banner tone="attention">{t('merchantPortal.error.link.rejected')}</Banner>
        <Link href="/merchant/sign-in" className={LINK}>
          {t('identity.common.action.back-to-sign-in')}
        </Link>
      </div>
    ) : null;
  return { token: link.state === 'present' ? link.token : null, fallback };
}

/**
 * Confirms the address on a click, so a mail scanner that opens the link changes nothing. The
 * owner sets the password here: only the holder of the mailbox knows the one that counts.
 */
export function VerifyEmail({
  passwordMin,
  passwordMax,
}: {
  readonly passwordMin: number;
  readonly passwordMax: number;
}) {
  const t = useTranslations();
  const call = useCall();
  const { token, fallback } = useToken();
  const [state, setState] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  if (fallback !== null) return fallback;
  if (state !== null) {
    return (
      <div role="status" className="flex flex-col gap-3">
        <p>
          {t(
            state === 'active'
              ? 'merchantPortal.verify.active'
              : 'merchantPortal.verify.pending-approval',
          )}
        </p>
        <Link href="/merchant/sign-in?notice=verified" className={LINK}>
          {t('merchantPortal.sign-in.submit')}
        </Link>
      </div>
    );
  }
  return (
    <Form
      onSubmit={() => {
        if (password.length < passwordMin || password.length > passwordMax) {
          call.setProblem(
            t('identity.common.help.password', { min: passwordMin, max: passwordMax }),
          );
          return;
        }
        void call
          .run<{
            merchantState: string;
          }>('merchant-portal/public/verify-email', { token, password })
          .then((result) => {
            if (result === null) return;
            setPassword('');
            if (result.ok) setState(result.body.merchantState);
          });
      }}
    >
      <p className="text-fg-secondary">{t('merchantPortal.verify.intro')}</p>
      {call.problem === null ? null : <ProblemBanner message={call.problem} />}
      <PasswordField
        label={t('merchantPortal.verify.password')}
        help={t('identity.common.help.password', { min: passwordMin, max: passwordMax })}
        autoComplete="new-password"
        value={password}
        onChange={setPassword}
      />
      <Button type="submit" block loading={call.pending} disabled={call.blocked}>
        {t('merchantPortal.verify.submit')}
      </Button>
    </Form>
  );
}

export function AcceptInvitation({
  passwordMin,
  passwordMax,
}: {
  readonly passwordMin: number;
  readonly passwordMax: number;
}) {
  const t = useTranslations();
  const router = useRouter();
  const call = useCall();
  const { token, fallback } = useToken();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  if (fallback !== null) return fallback;

  async function submit() {
    if (name.trim() === '' || password.length < passwordMin || password.length > passwordMax) {
      call.setProblem(
        t('merchantPortal.invitation.missing', { min: passwordMin, max: passwordMax }),
      );
      return;
    }
    const result = await call.run('merchant-portal/public/accept-invitation', {
      token,
      displayName: name.trim(),
      password,
    });
    if (result === null) return;
    setPassword('');
    if (result.ok) router.replace('/merchant/sign-in?notice=joined');
  }

  return (
    <Form onSubmit={() => void submit()}>
      <p className="text-fg-secondary">{t('merchantPortal.invitation.intro')}</p>
      {call.problem === null ? null : <ProblemBanner message={call.problem} />}
      <TextField
        label={t('merchantPortal.sign-up.your-name')}
        name="displayName"
        autoComplete="name"
        maxLength={100}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <PasswordField
        label={t('identity.common.label.password')}
        help={t('identity.common.help.password', { min: passwordMin, max: passwordMax })}
        autoComplete="new-password"
        value={password}
        onChange={setPassword}
      />
      <Button type="submit" block loading={call.pending} disabled={call.blocked}>
        {t('merchantPortal.invitation.submit')}
      </Button>
    </Form>
  );
}

export function ForgotPasswordForm() {
  const t = useTranslations();
  const call = useCall();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);

  async function submit() {
    if (!EMAIL.test(email.trim())) {
      call.setProblem(t('merchantPortal.forgot.email-invalid'));
      return;
    }
    const result = await call.run('identity/merchant-user/password-reset', {
      email: email.trim(),
    });
    if (result?.ok === true) setSent(true);
  }

  return (
    <Form onSubmit={() => void submit()}>
      {sent ? (
        <Banner tone="info">{t('merchantPortal.forgot.sent')}</Banner>
      ) : (
        <>
          <p className="text-fg-secondary">{t('merchantPortal.forgot.intro')}</p>
          {call.problem === null ? null : <ProblemBanner message={call.problem} />}
          <TextField
            label={t('identity.common.label.email')}
            type="email"
            name="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <Button type="submit" block loading={call.pending} disabled={call.blocked}>
            {t('merchantPortal.forgot.submit')}
          </Button>
        </>
      )}
      <Link href="/merchant/sign-in" className={LINK}>
        {t('identity.common.action.back-to-sign-in')}
      </Link>
    </Form>
  );
}

export function ResetPasswordForm({
  passwordMin,
  passwordMax,
}: {
  readonly passwordMin: number;
  readonly passwordMax: number;
}) {
  const t = useTranslations();
  const router = useRouter();
  const call = useCall();
  const { token, fallback } = useToken();
  const [password, setPassword] = useState('');
  if (fallback !== null) return fallback;

  async function submit() {
    if (password.length < passwordMin || password.length > passwordMax) {
      call.setProblem(
        t('merchantPortal.sign-up.password-length', { min: passwordMin, max: passwordMax }),
      );
      return;
    }
    const result = await call.run('identity/merchant-user/password-reset/confirm', {
      token,
      password,
    });
    if (result === null) return;
    setPassword('');
    if (result.ok) router.replace('/merchant/sign-in?notice=password-changed');
  }

  return (
    <Form onSubmit={() => void submit()}>
      {call.problem === null ? null : <ProblemBanner message={call.problem} />}
      <PasswordField
        label={t('identity.common.label.new-password')}
        help={t('identity.common.help.password', { min: passwordMin, max: passwordMax })}
        autoComplete="new-password"
        value={password}
        onChange={setPassword}
      />
      <Button type="submit" block loading={call.pending} disabled={call.blocked}>
        {t('merchantPortal.reset.submit')}
      </Button>
    </Form>
  );
}
