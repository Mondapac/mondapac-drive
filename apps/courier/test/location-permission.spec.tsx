import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';
import type { LocationAccess } from '../src/location/tracking';
import {
  LocationPermissionScreen,
  type LocationRequests,
} from '../src/screens/LocationPermissionScreen';
import { privacyPolicyUrl } from '../src/platform/legal';

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const POLICY = 'https://drive.example.test/zz/legal/courier-privacy';

function requests(
  answers: { foreground?: LocationAccess; background?: LocationAccess; granted?: boolean } = {},
) {
  return {
    foregroundGranted: jest.fn(() => Promise.resolve(answers.granted ?? false)),
    foreground: jest.fn(() => Promise.resolve(answers.foreground ?? 'granted')),
    background: jest.fn(() => Promise.resolve(answers.background ?? 'granted')),
  } satisfies LocationRequests;
}

async function show(ask: LocationRequests, policyUrl: string | null = POLICY) {
  const onGranted = jest.fn();
  const onCancel = jest.fn();
  await render(
    <LocationPermissionScreen
      onGranted={onGranted}
      onCancel={onCancel}
      requests={ask}
      policyUrl={policyUrl}
    />,
  );
  return { onGranted, onCancel };
}

describe('location disclosure (Play prominent disclosure)', () => {
  it('says what, why, in the background and who sees it before any system prompt', async () => {
    const ask = requests();
    await show(ask);
    expect(
      screen.getByText(/collects your location .* even when the app is closed or not in use/),
    ).toBeOnTheScreen();
    expect(screen.getByText(/Mondapac dispatch sees your location/)).toBeOnTheScreen();
    expect(ask.foreground).not.toHaveBeenCalled();
    expect(ask.background).not.toHaveBeenCalled();
  });

  it('asks while-in-use first, then explains and asks for all the time', async () => {
    const ask = requests();
    const { onGranted } = await show(ask);
    await press('Agree and continue');
    await screen.findByText('One more step: allow all the time');
    expect(ask.foreground).toHaveBeenCalledTimes(1);
    expect(ask.background).not.toHaveBeenCalled();
    await press('Continue');
    expect(ask.background).toHaveBeenCalledTimes(1);
    expect(onGranted).toHaveBeenCalled();
  });

  it('goes straight to step 2 when while-in-use is already allowed', async () => {
    await show(requests({ granted: true }));
    await screen.findByText('One more step: allow all the time');
  });

  it('lets the courier decline, and sends a blocked one to Settings', async () => {
    const ask = requests({ background: 'blocked' });
    const { onCancel, onGranted } = await show(ask);
    await press('Not now');
    expect(onCancel).toHaveBeenCalled();

    await press('Agree and continue');
    await press('Continue');
    await screen.findByText(/Location access is off/);
    expect(onGranted).not.toHaveBeenCalled();
    const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    await press('Open Settings');
    expect(settings).toHaveBeenCalled();
  });

  it('links the Market privacy policy, and shows no link without one', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await show(requests());
    await press('Read the privacy policy');
    expect(open).toHaveBeenCalledWith(POLICY);
    await screen.unmount();
    await show(requests(), null);
    expect(screen.queryByRole('button', { name: 'Read the privacy policy' })).toBeNull();
  });
});

describe('privacy policy of the build', () => {
  it('takes only an https address from the build config', () => {
    expect(privacyPolicyUrl({ privacyPolicyUrl: POLICY })).toBe(POLICY);
    expect(privacyPolicyUrl({ privacyPolicyUrl: 'http://example.test/p' })).toBeNull();
    expect(privacyPolicyUrl({ privacyPolicyUrl: 'javascript:alert(1)' })).toBeNull();
    expect(privacyPolicyUrl({})).toBeNull();
    expect(privacyPolicyUrl(undefined)).toBeNull();
  });
});
