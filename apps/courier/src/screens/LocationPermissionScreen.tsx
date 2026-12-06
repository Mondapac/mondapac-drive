import { useEffect, useState } from 'react';
import { Linking, Platform } from 'react-native';
import {
  foregroundGranted,
  openAppSettings,
  requestBackgroundAccess,
  requestForegroundAccess,
  type LocationAccess,
} from '../location/tracking';
import { t } from '../i18n';
import { privacyPolicyUrl } from '../platform/legal';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { Screen } from '../ui/Screen';

/** The two system prompts, in the order both platforms need; tests pass fakes. */
export interface LocationRequests {
  readonly foregroundGranted: () => Promise<boolean>;
  readonly foreground: () => Promise<LocationAccess>;
  readonly background: () => Promise<LocationAccess>;
}

const deviceRequests: LocationRequests = {
  foregroundGranted,
  foreground: requestForegroundAccess,
  background: requestBackgroundAccess,
};

interface Props {
  readonly onGranted: () => void;
  readonly onCancel: () => void;
  readonly requests?: LocationRequests;
  /** The Market's privacy policy; the build's own by default. */
  readonly policyUrl?: string | null;
}

type Stage = 'disclosure' | 'background' | 'blocked';

/**
 * Google Play's "prominent disclosure" and Apple's purpose text for background location: the
 * app says what it collects, why, that it keeps collecting when closed, and who sees it, and the
 * courier agrees before any system prompt shows. Then a second screen explains the background
 * ("all the time") prompt, which Android 11 and later show on a settings page of their own.
 */
export function LocationPermissionScreen({
  onGranted,
  onCancel,
  requests = deviceRequests,
  policyUrl = privacyPolicyUrl(),
}: Props) {
  const [stage, setStage] = useState<Stage>('disclosure');
  const [busy, setBusy] = useState(false);

  // A courier who already allowed "while using" (an earlier visit) goes straight to step 2.
  useEffect(() => {
    let active = true;
    requests
      .foregroundGranted()
      .then((granted) => {
        if (active && granted) setStage('background');
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [requests]);

  const run = async (request: () => Promise<LocationAccess>, next: () => void) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await request();
      if (result === 'granted') next();
      else if (result === 'blocked') setStage('blocked');
    } catch {
      setStage('blocked');
    } finally {
      setBusy(false);
    }
  };

  // Step 2 has its own explanation and its own tap, as Android asks for background location.
  const agree = () => run(requests.foreground, () => setStage('background'));

  const ios = Platform.OS === 'ios';
  const cancel = (
    <Button
      label={t(stage === 'disclosure' ? 'permissions.location.decline' : 'common.cancel')}
      variant="secondary"
      testID="location-decline"
      onPress={onCancel}
    />
  );

  if (stage === 'blocked') {
    return (
      <Screen title={t('permissions.location.title')} testID="location-permission-screen">
        <Notice tone="warning" text={t('permissions.location.denied')} />
        <Button
          label={t('permissions.location.openSettings')}
          testID="location-open-settings"
          onPress={() => void openAppSettings()}
        />
        {cancel}
      </Screen>
    );
  }

  if (stage === 'background') {
    return (
      <Screen title={t('permissions.location.backgroundTitle')} testID="location-permission-screen">
        <Notice text={t('permissions.location.backgroundBody')} />
        <Notice text={t(ios ? 'permissions.location.ios' : 'permissions.location.android')} />
        <Button
          label={t('permissions.location.continue')}
          busy={busy}
          testID="location-background-continue"
          onPress={() => void run(requests.background, onGranted)}
        />
        {cancel}
      </Screen>
    );
  }

  return (
    <Screen title={t('permissions.location.title')} testID="location-permission-screen">
      <Notice text={t('permissions.location.disclosure')} />
      <Notice text={t('permissions.location.sharedWith')} />
      <Notice
        text={t(
          ios ? 'permissions.location.iosForeground' : 'permissions.location.androidForeground',
        )}
      />
      {policyUrl ? (
        <Button
          label={t('permissions.location.privacyPolicy')}
          variant="link"
          size="small"
          testID="location-privacy-policy"
          onPress={() => void Linking.openURL(policyUrl)}
        />
      ) : null}
      <Button
        label={t('permissions.location.agree')}
        busy={busy}
        testID="location-agree"
        onPress={() => void agree()}
      />
      {cancel}
    </Screen>
  );
}
