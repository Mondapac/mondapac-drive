import { act, fireEvent, screen } from '@testing-library/react-native';
import * as FileSystem from 'expo-file-system';
import { ApiError, type CourierApi } from '../src/api/client';
import { HomeScreen } from '../src/screens/HomeScreen';
import { JobScreen } from '../src/screens/JobScreen';
import type { PushService } from '../src/push/push-service';
import { MARKETS } from './markets';
import { acceptNextOffer, createHarness, renderWith, slide, type Harness } from './render';

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const typeInto = (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);
const TEMPERATURE = 'Box temperature (°C)';
const NO_SIGNAL = /^No signal\. Updates saved on this phone: (\d+)\./;
const { __files: deviceFiles } = FileSystem as unknown as { __files: Set<string> };
const noPush: PushService = {
  deviceToken: () => Promise.resolve(null),
  onOffer: () => () => {},
  onMessage: () => () => {},
};

beforeEach(() => deviceFiles.clear());

/** The mock behind a switch: with the signal off, job updates and uploads get no answer. */
function withSignal(harness: Harness) {
  const real = harness.mock.api;
  let on = true;
  const down = () => Promise.reject(new ApiError(0, 'network.unavailable'));
  const api: CourierApi = {
    ...real,
    recordEvent: (deliveryId, event) => (on ? real.recordEvent(deliveryId, event) : down()),
    uploadProofPhoto: (deliveryId, photo) =>
      on ? real.uploadProofPhoto(deliveryId, photo) : down(),
  };
  (harness as { api: CourierApi }).api = api;
  return {
    off: () => {
      on = false;
    },
    on: () => {
      on = true;
    },
  };
}

describe.each(MARKETS)('a shift with poor signal in $marketId', (settings) => {
  const max = settings.coldChain.chilled.maxCelsius;

  async function openJob() {
    const harness = await createHarness({ settings });
    const signal = withSignal(harness);
    const deliveryId = await acceptNextOffer(harness);
    await renderWith(harness, <JobScreen deliveryId={deliveryId} onDone={jest.fn()} />);
    await screen.findByText('Head to pickup');
    return { harness, signal, deliveryId };
  }

  it('moves on without signal, says so, and sends the steps in order once it is back', async () => {
    const { harness, signal } = await openJob();
    signal.off();
    await slide('I have arrived at pickup');
    await screen.findByText('At pickup');
    expect(screen.getByText(NO_SIGNAL)).toHaveTextContent(/: 1\./);
    await typeInto(TEMPERATURE, String(max));
    await slide('Picked up');
    await screen.findByText('Head to drop-off');
    expect(screen.getByText(NO_SIGNAL)).toHaveTextContent(/: 2\./);
    expect(harness.mock.inspect.events()).toEqual([]);

    signal.on();
    await press('Send now');
    await screen.findByText('Head to drop-off');
    expect(screen.queryByText(NO_SIGNAL)).toBeNull();
    expect(harness.mock.inspect.events().map((entry) => entry.event)).toEqual([
      { type: 'arrived_at_pickup' },
      { type: 'picked_up', temperatureCelsius: max },
    ]);
    expect(harness.outboxStorage.saved()).toEqual([]);
  });

  it('never queues a PIN: it needs signal at the door, and offers the photo', async () => {
    const { harness, signal } = await openJob();
    await slide('I have arrived at pickup');
    await screen.findByText('At pickup');
    await typeInto(TEMPERATURE, String(max));
    await slide('Picked up');
    await screen.findByText('Head to drop-off');
    await slide('I have arrived at drop-off');
    await screen.findByText('At drop-off');

    signal.off();
    await typeInto(TEMPERATURE, String(max));
    await typeInto('PIN from the customer', harness.mock.inspect.pin);
    await press('Complete delivery');
    await screen.findByText(/The PIN is checked online/);
    expect(screen.getByText('At drop-off')).toBeOnTheScreen();
    expect(harness.outboxStorage.saved()).toEqual([]);
    expect(JSON.stringify(harness.outboxStorage.saved())).not.toContain(harness.mock.inspect.pin);
  });

  it('keeps a photo delivery until the signal is back, then deletes the photo', async () => {
    const { harness, signal, deliveryId } = await openJob();
    await slide('I have arrived at pickup');
    await screen.findByText('At pickup');
    await typeInto(TEMPERATURE, String(max));
    await slide('Picked up');
    await screen.findByText('Head to drop-off');
    signal.off();
    await slide('I have arrived at drop-off');
    await screen.findByText('At drop-off');
    await typeInto(TEMPERATURE, String(max));
    await press('Photo');
    await press('Take photo');
    await screen.findByText('Photo ready to upload.');
    await press('Complete delivery');

    await screen.findByText('Saved on this phone. It is sent as soon as there is signal.');
    expect(screen.getByText('Delivered')).toBeOnTheScreen();
    // The photo waits with the update; leaving the screen does not delete it.
    expect(deviceFiles.has('file:///compressed.jpg')).toBe(true);

    signal.on();
    await press('Send now');
    await screen.findByText('This delivery is finished.');
    expect(harness.mock.inspect.events().map((entry) => entry.event.type)).toEqual([
      'arrived_at_pickup',
      'picked_up',
      'arrived_at_dropoff',
      'delivered',
    ]);
    expect(harness.mock.inspect.events().at(-1)?.event).toMatchObject({
      proof: { kind: 'photo', photoRef: `mock/proof/${deliveryId}.jpg` },
    });
    expect(deviceFiles.size).toBe(0);
  });

  it('warns on the home screen while updates wait', async () => {
    const harness = await createHarness({ settings });
    const deliveryId = await acceptNextOffer(harness);
    await harness.outboxStorage.save([
      { deliveryId, event: { type: 'arrived_at_pickup' }, queuedAt: 0, attempts: 2 },
    ]);
    const signal = withSignal(harness);
    signal.off();
    await renderWith(
      harness,
      <HomeScreen
        onOpenJob={jest.fn()}
        onOpenEarnings={jest.fn()}
        onNeedLocation={jest.fn()}
        push={noPush}
      />,
    );
    await screen.findByText(/Signing out now deletes the updates/);
    signal.on();
    await act(() => press('Send now'));
    await screen.findByTestId('home-shift-state');
    expect(screen.queryByText(NO_SIGNAL)).toBeNull();
    expect(harness.mock.inspect.events()).toHaveLength(1);
  });
});
