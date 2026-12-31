import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Linking, Text, Vibration } from 'react-native';
import { AccountScreen } from '../src/account/AccountScreen';
import { summariseDocuments } from '../src/account/documents';
import { ApiError } from '../src/api/client';
import type { ProfileDocument } from '../src/api/schemas';
import { directionsUrlFor } from '../src/domain/navigation';
import { fractionDigitsOf, goalProgress } from '../src/goals/goal';
import { DEFAULT_PREFS, parseGoal, parsePrefs } from '../src/prefs/prefs';
import { memoryPrefsStorage, PrefsProvider } from '../src/prefs/PrefsProvider';
import { AppProviders, createQueryClient } from '../src/providers';
import { HomeScreen } from '../src/screens/HomeScreen';
import { JobScreen } from '../src/screens/JobScreen';
import { MapStage } from '../src/ui/MapStage';
import { TabBar } from '../src/ui/TabBar';
import { darkPalette, lightPalette, useTheme } from '../src/ui/theme';
import { MARKETS } from './markets';
import { acceptNextOffer, createHarness, renderWith, type Harness } from './render';

describe('preferences', () => {
  it('falls back to the defaults for anything missing, unknown or damaged', () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('not json')).toEqual(DEFAULT_PREFS);
    expect(
      parsePrefs(JSON.stringify({ theme: 'purple', navApp: 'waze', vibration: 'yes' })),
    ).toEqual({ ...DEFAULT_PREFS, navApp: 'waze' });
    expect(
      parsePrefs(JSON.stringify({ dailyGoal: { amount: '-5', currency: 'AUD' } })).dailyGoal,
    ).toBeNull();
    expect(
      parsePrefs(JSON.stringify({ dailyGoal: { amount: '15000', currency: 'AUD' } })).dailyGoal,
    ).toEqual({ amount: '15000', currency: 'AUD' });
  });

  it.each(MARKETS)('reads a typed goal in the currency of $marketId', (settings) => {
    const digits = fractionDigitsOf(settings.currency, settings.locale);
    expect(parseGoal('', digits)).toBeNull();
    expect(parseGoal('150', digits)).toBe(150 * 10 ** digits);
    expect(parseGoal('abc', digits)).toBeUndefined();
    expect(parseGoal('0', digits)).toBeUndefined();
    // More decimals than the currency has is a typo, not a rounding job.
    expect(parseGoal('150.505', digits)).toBeUndefined();
    if (digits === 2) expect(parseGoal('150,5', digits)).toBe(15050);
    else expect(parseGoal('150.5', digits)).toBeUndefined();
  });
});

describe('daily goal progress', () => {
  it.each(MARKETS)('measures today against the goal in $currency only', ({ currency }) => {
    const goal = { amount: '1000', currency };
    expect(goalProgress({ amount: '250', currency }, goal)).toEqual({
      fraction: 0.25,
      reached: false,
      leftMinor: 750n,
    });
    expect(goalProgress({ amount: '1200', currency }, goal)?.reached).toBe(true);
    expect(goalProgress({ amount: '-10', currency }, goal)?.fraction).toBe(0);
    expect(goalProgress({ amount: '250', currency }, null)).toBeNull();
    expect(goalProgress({ amount: '250', currency: 'XXX' }, goal)).toBeNull();
  });
});

describe('directions app', () => {
  const point = { lat: -27.48, lng: 153.03 };
  it('opens the courier\u2019s chosen app, or the phone\u2019s own', () => {
    expect(directionsUrlFor(point, 'android', 'default')).toBe('google.navigation:q=-27.48,153.03');
    expect(directionsUrlFor(point, 'ios', 'default')).toBe('maps://?daddr=-27.48,153.03&dirflg=d');
    expect(directionsUrlFor(point, 'ios', 'google')).toBe(
      'comgooglemaps://?daddr=-27.48,153.03&directionsmode=driving',
    );
    expect(directionsUrlFor(point, 'android', 'waze')).toBe(
      'https://waze.com/ul?ll=-27.48,153.03&navigate=yes',
    );
    expect(directionsUrlFor('1 Sample St', 'android', 'waze')).toBe(
      'https://waze.com/ul?q=1%20Sample%20St&navigate=yes',
    );
  });
});

describe('documents summary', () => {
  const doc = (status: ProfileDocument['status'], expiresAt: string | null): ProfileDocument => ({
    id: `${status}-${expiresAt}`,
    type: 'licence',
    vehicleId: null,
    expiresAt,
    status,
    rejectionReason: null,
  });
  it('counts documents to act on and documents expiring within 30 days', () => {
    const now = Date.parse('2026-10-24T00:00:00Z');
    expect(
      summariseDocuments(
        [
          doc('verified', '2026-11-10T00:00:00Z'),
          doc('verified', '2027-10-24T00:00:00Z'),
          doc('rejected', null),
          doc('submitted', null),
        ],
        now,
      ),
    ).toEqual({ attention: 1, expiring: 1, total: 4 });
  });
});

describe('map stage', () => {
  it.each([true, false])('shows every part with the map %s', async (withMap) => {
    const harness = await createHarness();
    await renderWith(
      harness,
      <MapStage
        title="Head to pickup"
        withMap={withMap}
        top={<Text>top</Text>}
        floating={<Text>floating</Text>}
        footer={<Text>footer</Text>}
      >
        <Text>content</Text>
      </MapStage>,
    );
    for (const part of ['Head to pickup', 'top', 'floating', 'footer', 'content']) {
      expect(await screen.findByText(part)).toBeOnTheScreen();
    }
    expect(screen.queryByTestId('live-map') !== null).toBe(withMap);
    if (withMap) {
      const handle = screen.getByRole('button', { name: 'Show more' });
      await fireEvent.press(handle);
      expect(await screen.findByRole('button', { name: 'Show less' })).toBeOnTheScreen();
    }
  });
});

function Swatch() {
  return <Text testID="swatch">{useTheme().background}</Text>;
}

it('follows the courier\u2019s light or dark choice over the phone\u2019s', async () => {
  const harness = await createHarness();
  const queryClient = createQueryClient();
  await render(
    <PrefsProvider storage={memoryPrefsStorage({ theme: 'dark' })}>
      <AppProviders
        api={harness.api}
        clock={harness.clock}
        queryClient={queryClient}
        storage={harness.storage}
        tracking={harness.tracking}
        outboxStorage={harness.outboxStorage}
      >
        <Swatch />
      </AppProviders>
    </PrefsProvider>,
  );
  await waitFor(() =>
    expect(screen.getByTestId('swatch')).toHaveTextContent(darkPalette.background),
  );
  expect(darkPalette.background).not.toBe(lightPalette.background);
});

async function renderWithPrefs(
  harness: Harness,
  ui: ReactElement,
  prefs: Parameters<typeof memoryPrefsStorage>[0] = {},
) {
  const storage = memoryPrefsStorage(prefs);
  const queryClient = createQueryClient();
  await render(
    <AppProviders
      api={harness.api}
      clock={harness.clock}
      queryClient={queryClient}
      storage={harness.storage}
      tracking={harness.tracking}
      outboxStorage={harness.outboxStorage}
      prefsStorage={storage}
    >
      {ui}
    </AppProviders>,
  );
  return storage;
}

describe.each(MARKETS)('account and goal in $marketId', (settings) => {
  it('saves a daily goal and shows today against it on the home pill', async () => {
    const harness = await createHarness({ settings });
    jest.spyOn(harness.api, 'earnings').mockResolvedValue({
      today: { amount: settings.currency === 'JPY' ? '50' : '5000', currency: settings.currency },
      week: { amount: '0', currency: settings.currency },
      deliveriesToday: 3,
    });
    const storage = await renderWithPrefs(
      harness,
      <>
        <AccountScreen />
        <HomeScreen onOpenJob={jest.fn()} onOpenEarnings={jest.fn()} onNeedLocation={jest.fn()} />
      </>,
    );
    await fireEvent.press(await screen.findByRole('button', { name: /Daily earnings goal/ }));
    await fireEvent.changeText(
      screen.getByLabelText(`Goal for each day (${settings.currency})`),
      '100',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Save goal' }));
    await screen.findByTestId('home-goal-ring');
    const saved = parsePrefs(await storage.load());
    const digits = fractionDigitsOf(settings.currency, settings.locale);
    expect(saved.dailyGoal).toEqual({
      amount: String(100 * 10 ** digits),
      currency: settings.currency,
    });
    expect(screen.getByTestId('home-earnings-pill')).toHaveProp(
      'accessibilityLabel',
      expect.stringContaining('goal'),
    );
  });

  it('refuses a goal it cannot read', async () => {
    const harness = await createHarness({ settings });
    await renderWithPrefs(harness, <AccountScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: /Daily earnings goal/ }));
    await fireEvent.changeText(
      screen.getByLabelText(`Goal for each day (${settings.currency})`),
      'lots',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Save goal' }));
    expect(screen.getByText('Enter an amount, such as 150.')).toBeOnTheScreen();
  });

  it('picks the directions app the job then opens', async () => {
    const harness = await createHarness({ settings });
    const id = await acceptNextOffer(harness);
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await renderWithPrefs(
      harness,
      <>
        <AccountScreen />
        <JobScreen deliveryId={id} onDone={jest.fn()} />
      </>,
    );
    await fireEvent.press(await screen.findByRole('button', { name: /Directions app/ }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Waze' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Navigate' }));
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/waze\.com\/ul\?/));
    open.mockRestore();
  });
});

describe('offer alert', () => {
  it.each([true, false])('vibrates for a new offer when vibration is %s', async (vibration) => {
    const harness = await createHarness();
    const buzz = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
    await renderWithPrefs(
      harness,
      <HomeScreen onOpenJob={jest.fn()} onOpenEarnings={jest.fn()} onNeedLocation={jest.fn()} />,
      { vibration },
    );
    await screen.findByText('You are offline');
    const goOnline = screen.getByRole('button', { name: 'Go online' });
    await waitFor(() => expect(goOnline).toBeEnabled());
    await fireEvent.press(goOnline);
    await screen.findByText('New delivery offer');
    expect(screen.getByTestId('offer-takeover')).toBeOnTheScreen();
    expect(buzz).toHaveBeenCalledTimes(vibration ? 1 : 0);
    buzz.mockRestore();
  });
});

it('says the connection is lost when the status cannot be reached, not why it failed', async () => {
  const harness = await createHarness();
  jest.spyOn(harness.api, 'status').mockRejectedValue(new ApiError(0, 'network.unavailable'));
  await renderWith(
    harness,
    <HomeScreen onOpenJob={jest.fn()} onOpenEarnings={jest.fn()} onNeedLocation={jest.fn()} />,
  );
  expect(await screen.findByTestId('connection-lost')).toBeOnTheScreen();
});

describe('tab bar', () => {
  it('moves to a tab once, unless the press was taken over', async () => {
    const harness = await createHarness();
    const navigateToTab = jest.fn();
    const emit = jest.fn(() => ({ defaultPrevented: false }));
    const state = {
      index: 0,
      routes: ['home', 'earnings', 'messages', 'account'].map((name) => ({
        key: `${name}-k`,
        name,
      })),
    };
    await renderWith(
      harness,
      <TabBar state={state} emitter={{ emit }} navigateToTab={navigateToTab} />,
    );
    await fireEvent.press(screen.getByRole('tab', { name: 'Account' }));
    expect(emit).toHaveBeenCalledWith({
      type: 'tabPress',
      target: 'account-k',
      canPreventDefault: true,
    });
    expect(navigateToTab).toHaveBeenCalledWith('account-k');
    // The tab already shown does not navigate again.
    await fireEvent.press(screen.getByRole('tab', { name: 'Home' }));
    expect(navigateToTab).toHaveBeenCalledTimes(1);
    emit.mockReturnValue({ defaultPrevented: true });
    await fireEvent.press(screen.getByRole('tab', { name: 'Earnings' }));
    expect(navigateToTab).toHaveBeenCalledTimes(1);
  });
});
