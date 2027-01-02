import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import type * as ReactModule from 'react';
import type * as ReactNative from 'react-native';
import { Linking } from 'react-native';
import { setLocaleForTesting, t } from '../src/i18n';
import { fallbackLocale, PSEUDO_LOCALE } from '../src/i18n/locales';
import { JobScreen } from '../src/screens/JobScreen';
import { MARKETS } from './markets';
import { acceptNextOffer, createHarness, renderWith, slide } from './render';

// As in setup.ts, but the camera view keeps its props, so a test can hand it a barcode.
jest.mock('expo-camera', () => {
  const React = jest.requireActual<typeof ReactModule>('react');
  const { View } = jest.requireActual<typeof ReactNative>('react-native');
  return {
    CameraView: (props: object) => React.createElement(View, props),
    useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
  };
});

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const typeInto = (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);
const camera = (data: string) =>
  act(() => fireEvent(screen.getByTestId('parcel-camera'), 'barcodeScanned', { data }));
const slider = () => screen.getByRole('button', { name: 'Picked up' });

afterEach(() => setLocaleForTesting(fallbackLocale()));

describe.each(MARKETS)('parcel scanning in $marketId', (settings) => {
  const max = settings.coldChain.chilled.maxCelsius;

  async function atPickup(
    policy: Parameters<
      Awaited<ReturnType<typeof createHarness>>['mock']['inspect']['setScanPolicy']
    >[0] = {},
  ) {
    const harness = await createHarness({ settings });
    harness.mock.inspect.setScanPolicy(policy);
    const deliveryId = await acceptNextOffer(harness);
    await harness.api.recordEvent(deliveryId, { type: 'arrived_at_pickup' });
    await renderWith(harness, <JobScreen deliveryId={deliveryId} onDone={jest.fn()} />);
    await screen.findByText('At pickup');
    const [first, second] = (await harness.api.parcels(deliveryId)).parcels.map((p) => p.code) as [
      string,
      string,
    ];
    return { harness, deliveryId, first, second };
  }

  it('lists the parcels, ticks each one read and posts a held code once', async () => {
    jest
      .mocked(Location.getForegroundPermissionsAsync)
      .mockResolvedValue({ granted: true } as Location.LocationPermissionResponse);
    Object.assign(Location, {
      getLastKnownPositionAsync: jest.fn(() =>
        Promise.resolve({ coords: { latitude: 1.5, longitude: 2.5 } }),
      ),
    });
    const { harness, first, second } = await atPickup();
    await screen.findByText('0 of 2 scanned');
    expect(screen.queryByTestId('parcel-camera')).toBeNull();

    await press('Scan parcels');
    await camera(first);
    await camera(first);
    await screen.findByText('1 of 2 scanned');
    expect(screen.getByLabelText(`Parcel 1, ${first}, scanned`)).toBeOnTheScreen();
    expect(screen.getByLabelText(`Parcel 2, ${second}, not scanned`)).toBeOnTheScreen();
    expect(screen.getByText(`Still to scan: ${second}`)).toBeOnTheScreen();
    expect(harness.mock.inspect.scans()).toEqual([
      expect.objectContaining({
        stage: 'pickup',
        scans: [{ code: first, method: 'camera' }],
        point: { lat: 1.5, lng: 2.5 },
      }),
    ]);

    await camera(second);
    await screen.findByText('All parcels scanned.');
  });

  it('flags a code of no delivery and a parcel of another delivery', async () => {
    const { harness } = await atPickup();
    harness.mock.inspect.addOtherParcel('OTHER-1', 3);
    await screen.findByText('Parcels');
    await press('Scan parcels');
    await camera('12345');
    await screen.findByText('12345 is not for this delivery.');
    await camera('OTHER-1');
    await screen.findByText('OTHER-1: this parcel is for delivery #3.');
  });

  it('takes a code by hand only with a reason', async () => {
    const { harness, first } = await atPickup();
    await screen.findByText('Parcels');
    await press('Enter code by hand');
    await typeInto('Parcel code', first);
    expect(screen.getByRole('button', { name: 'Add parcel' })).toBeDisabled();
    await typeInto("Why it can't be scanned", '   ');
    expect(screen.getByRole('button', { name: 'Add parcel' })).toBeDisabled();
    await typeInto("Why it can't be scanned", 'Label torn');
    await press('Add parcel');
    await screen.findByText('1 of 2 scanned');
    expect(harness.mock.inspect.scans()[0]?.scans).toEqual([
      { code: first, method: 'manual', reason: 'Label torn' },
    ]);
  });

  it('has no manual entry where the Market switched it off, and no panel when off', async () => {
    await atPickup({ allowManualEntry: false });
    await screen.findByText('Parcels');
    expect(screen.queryByRole('button', { name: 'Enter code by hand' })).toBeNull();
    await screen.unmount();
    await atPickup({ pickup: 'off' });
    await waitFor(() => expect(screen.queryByText('Parcels')).toBeNull());
  });

  it('holds the pickup back while a required scan is missing', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const { first, second } = await atPickup({ pickup: 'required' });
    await screen.findByText('Scan every parcel before you confirm.');
    await typeInto('Box temperature (°C)', String(max));
    expect(slider()).toBeDisabled();
    await press('Call dispatch');
    expect(open).toHaveBeenCalledWith(`tel:${settings.supportPhone}`);

    await press('Scan parcels');
    await camera(first);
    await screen.findByText('1 of 2 scanned');
    expect(slider()).toBeDisabled();
    await camera(second);
    await waitFor(() => expect(slider()).toBeEnabled());
    await slide('Picked up');
    await screen.findByText('Head to drop-off');
  });

  it('lets the dispatcher override a blocked stop', async () => {
    const { harness, deliveryId } = await atPickup({ pickup: 'required' });
    await screen.findByText('Scan every parcel before you confirm.');
    await typeInto('Box temperature (°C)', String(max));
    harness.mock.inspect.override(deliveryId, 'pickup');
    await press('Check again');
    await waitFor(() => expect(slider()).toBeEnabled());
  });

  it("shows the server's refusal with the panel and a way to reach dispatch", async () => {
    const { harness } = await atPickup({ pickup: 'optional' });
    await screen.findByText('Parcels');
    await typeInto('Box temperature (°C)', String(max));
    expect(slider()).toBeEnabled();
    // The rule changes after the screen loaded.
    harness.mock.inspect.setScanPolicy({ pickup: 'required' });
    await slide('Picked up');
    await screen.findByText(t('scan.refusedRequired'));
    await screen.findByRole('button', { name: 'Call dispatch' });
    await waitFor(() => expect(slider()).toBeDisabled());
  });

  it('is fully translated, with its warnings and the manual form', async () => {
    setLocaleForTesting(PSEUDO_LOCALE);
    const harness = await createHarness({ settings });
    harness.mock.inspect.setScanPolicy({ pickup: 'required' });
    const deliveryId = await acceptNextOffer(harness);
    await renderWith(harness, <JobScreen deliveryId={deliveryId} onDone={jest.fn()} />);
    await screen.findByText(t('scan.required'));
    await press(t('scan.open'));
    await camera('12345');
    await screen.findByText(t('scan.wrong', { code: '12345' }));
    await press(t('scan.manual'));
    expect(screen.getByLabelText(t('scan.reason'))).toBeOnTheScreen();
  });
});
