import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Linking } from 'react-native';
import { ApiError } from '../api/client';
import { signInInput } from '../api/schemas';
import { t, type TranslationKey } from '../i18n';
import { env } from '../platform/env';
import { privacyPolicyUrl } from '../platform/legal';
import { useSession } from '../providers';
import { Button } from '../ui/Button';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { Screen } from '../ui/Screen';
import { TextField } from '../ui/TextField';
import fixture from '../api/mock/mock-market.json';

/** Identity's refusals of a sign-in, in the courier's words. */
const REFUSALS: Readonly<Record<string, TranslationKey>> = {
  'credentials.invalid': 'signIn.failed',
  'account.disabled': 'signIn.disabled',
  'request.throttled': 'signIn.throttled',
};

function refusal(error: unknown): string {
  const key = error instanceof ApiError ? REFUSALS[error.code] : undefined;
  return key ? t(key) : errorMessage(error);
}

/** Courier sign-in with the email and password of the account an operator invited. */
export function SignInScreen({
  demo = env.demo,
  policyUrl = privacyPolicyUrl(),
}: { readonly demo?: boolean; readonly policyUrl?: string | null } = {}) {
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const input = signInInput.safeParse({ email: email.trim(), password });
  const submit = useMutation({
    mutationFn: async () => {
      if (!input.success) throw new Error('invalid');
      await signIn(input.data);
    },
    // The password never stays on screen after an attempt.
    onSettled: () => setPassword(''),
  });

  return (
    <Screen title={t('signIn.title')} testID="sign-in-screen">
      {demo ? <Notice text={t('demo.signInHint', { pin: fixture.deliveryPin })} /> : null}
      <TextField
        label={t('signIn.email')}
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoComplete="email"
        maxLength={254}
        testID="sign-in-email"
      />
      <TextField
        label={t('signIn.password')}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="password"
        maxLength={256}
        testID="sign-in-password"
      />
      {email && password && !input.success ? <Notice text={t('signIn.invalid')} /> : null}
      {submit.isError && <Notice tone="danger" text={refusal(submit.error)} />}
      <Button
        label={t('signIn.submit')}
        busy={submit.isPending}
        disabled={!input.success}
        testID="sign-in-submit"
        onPress={() => submit.mutate()}
      />
      {policyUrl ? (
        <Button
          label={t('signIn.privacyPolicy')}
          variant="link"
          size="small"
          testID="sign-in-privacy-policy"
          onPress={() => void Linking.openURL(policyUrl)}
        />
      ) : null}
    </Screen>
  );
}
