import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Camera from 'expo-camera';
import * as FileSystem from 'expo-file-system';
import { ImageManipulator } from 'expo-image-manipulator';
import { Linking } from 'react-native';
import { ApiError } from '../src/api/client';
import { MOCK_PIN_ATTEMPTS } from '../src/api/mock/mock-client';
import { JobScreen } from '../src/screens/JobScreen';
import { MARKETS } from './markets';
import { acceptNextOffer, createHarness, renderWith, slide, type Harness } from './render';

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const typeInto = (label: string, value: string) =>
  fireEvent.changeText(screen.getByLabelText(label), value);
const TEMPERATURE = 'Box temperature (°C)';
const { __files: deviceFiles } = FileSystem as unknown as { __files: Set<string> };
const { __takePictureAsync: takePictureAsync } = Camera as unknown as {
  __takePictureAsync: jest.Mock;
};

beforeEach(() => deviceFiles.clear());

describe.each(MARKETS)('active job in $marketId', (settings) => {
  const max = settings.coldChain.chilled.maxCelsius;

  /** The mock's first offer is a chilled parcel. */
  async function openJob() {
    const harness = await createHarness({ settings });
    const deliveryId = await acceptNextOffer(harness);
    const onDone = jest.fn();
    await renderWith(harness, <JobScreen deliveryId={deliveryId} onDone={onDone} />);
    await screen.findByText('Head to pickup');
    return { harness, deliveryId, onDone };
  }

  async function reachDropoff() {
    const opened = await openJob();
    await slide('I have arrived at pickup');
    await screen.findByText('At pickup');
    await typeInto(TEMPERATURE, String(max));
    await slide('Picked up');
    await screen.findByText('Head to drop-off');
    await slide('I have arrived at drop-off');
    await screen.findByText('At drop-off');
    return opened;
  }

  it('runs pickup to drop-off with cold-chain readings and the customer PIN', async () => {
    const { harness, onDone } = await openJob();
    await slide('I have arrived at pickup');
    await screen.findByText('At pickup');

    expect(screen.getByRole('button', { name: 'Picked up' })).toBeDisabled();
    await typeInto(TEMPERATURE, String(max - 1));
    await slide('Picked up');
    await screen.findByText('Head to drop-off');

    await slide('I have arrived at drop-off');
    await screen.findByText('At drop-off');
    await typeInto(TEMPERATURE, String(max));
    expect(screen.getByRole('button', { name: 'Complete delivery' })).toBeDisabled();
    await typeInto('PIN from the customer', harness.mock.inspect.pin);
    await press('Complete delivery');
    await screen.findByText('Delivered');

    const events = harness.mock.inspect.events().map((entry) => entry.event);
    expect(events).toEqual([
      { type: 'arrived_at_pickup' },
      { type: 'picked_up', temperatureCelsius: max - 1 },
      { type: 'arrived_at_dropoff' },
      {
        type: 'delivered',
        temperatureCelsius: max,
        proof: { kind: 'pin', pin: harness.mock.inspect.pin },
      },
    ]);
    expect((await harness.api.status()).activeDeliveryId).toBeNull();

    await press('Back to home');
    expect(onDone).toHaveBeenCalled();
  });

  it('warns above the Market limit at pickup and keeps the goods from being picked up', async () => {
    const { harness } = await openJob();
    await slide('I have arrived at pickup');
    await screen.findByText('At pickup');

    await typeInto(TEMPERATURE, String(max + 1));
    expect(
      screen.getByText(`${max + 1} °C is above the ${max} °C limit. Do not hand over the goods.`),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Picked up' })).toBeDisabled();

    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await press('Call support');
    expect(openURL).toHaveBeenCalledWith(`tel:${settings.supportPhone}`);
    expect(harness.mock.inspect.events().map((entry) => entry.event.type)).toEqual([
      'arrived_at_pickup',
    ]);
  });

  it('turns a breach at drop-off into a failed delivery with the cold-chain reason', async () => {
    const { harness } = await reachDropoff();
    await typeInto(TEMPERATURE, String(max + 2));
    expect(screen.queryByText('Proof of delivery')).toBeNull();
    expect(screen.getByRole('button', { name: 'Complete delivery' })).toBeDisabled();

    await press("Can't deliver");
    await press('Report failed delivery');
    await screen.findByText('Delivery failed');
    expect(harness.mock.inspect.events().at(-1)?.event).toEqual({
      type: 'delivery_failed',
      reason: 'cold_chain_breach',
      details: '',
    });
  });

  it('shows the refusal when the PIN does not match', async () => {
    await reachDropoff();
    await typeInto(TEMPERATURE, String(max));
    await typeInto('PIN from the customer', '9999');
    await press('Complete delivery');
    await screen.findByText('The PIN does not match. Ask the customer again.');
    expect(screen.getByText('At drop-off')).toBeOnTheScreen();
  });

  it('closes PIN entry when the server locks it and takes a photo instead', async () => {
    const { harness } = await reachDropoff();
    await typeInto(TEMPERATURE, String(max));
    for (let attempt = 0; attempt < MOCK_PIN_ATTEMPTS; attempt += 1) {
      await typeInto('PIN from the customer', '9999');
      await press('Complete delivery');
      await screen.findByText('The PIN does not match. Ask the customer again.');
    }
    await typeInto('PIN from the customer', '9999');
    await press('Complete delivery');
    await screen.findByText(
      'Too many wrong PINs for this delivery. Take a photo as proof instead.',
    );
    expect(screen.queryByRole('button', { name: 'Customer PIN' })).toBeNull();

    await press('Take photo');
    await screen.findByText('Photo ready to upload.');
    await press('Complete delivery');
    await screen.findByText('Delivered');
    expect(harness.mock.inspect.events().at(-1)?.event).toMatchObject({ proof: { kind: 'photo' } });
  });

  it('uploads a compressed photo as proof', async () => {
    const { harness, deliveryId } = await reachDropoff();
    const upload = jest.spyOn(harness.api, 'uploadProofPhoto');
    await typeInto(TEMPERATURE, String(max));
    await press('Photo');
    await press('Take photo');
    await screen.findByText('Photo ready to upload.');
    await press('Complete delivery');
    await screen.findByText('Delivered');
    expect(harness.mock.inspect.events().at(-1)?.event).toEqual({
      type: 'delivered',
      temperatureCelsius: max,
      proof: { kind: 'photo', photoRef: `mock/proof/${deliveryId}.jpg` },
    });
    // No EXIF from the camera, and the upload is always the re-encoded copy.
    expect(takePictureAsync).toHaveBeenCalledWith(expect.objectContaining({ exif: false }));
    const manipulate = jest.spyOn(ImageManipulator, 'manipulate');
    expect(manipulate).toHaveBeenCalledWith('file:///camera.jpg');
    expect(upload).toHaveBeenCalledWith(deliveryId, {
      uri: 'file:///compressed.jpg',
      mimeType: 'image/jpeg',
    });
    // Security L2: neither the original nor the uploaded copy stays on the phone.
    expect(deviceFiles.size).toBe(0);
  });

  it('deletes a retaken photo and a photo never sent when the courier leaves', async () => {
    await reachDropoff();
    await press('Photo');
    await press('Take photo');
    await screen.findByText('Photo ready to upload.');
    expect([...deviceFiles]).toEqual(['file:///compressed.jpg']);
    await press('Retake');
    expect(deviceFiles.size).toBe(0);

    await press('Take photo');
    await screen.findByText('Photo ready to upload.');
    expect(deviceFiles.size).toBe(1);
    await screen.unmount();
    expect(deviceFiles.size).toBe(0);
  });

  it('deletes the photo when the courier switches to the PIN', async () => {
    await reachDropoff();
    await press('Photo');
    await press('Take photo');
    await screen.findByText('Photo ready to upload.');
    expect(deviceFiles.size).toBe(1);
    await press('Customer PIN');
    expect(deviceFiles.size).toBe(0);
  });
});

describe.each(MARKETS)('a delivery dispatch gave directly in $marketId', (settings) => {
  const DECLINE = "Can't take this delivery";

  async function openDirect(reasons?: Parameters<Harness['mock']['inspect']['assignDirectly']>[0]) {
    const harness = await createHarness({ settings });
    await harness.api.setShift('online');
    const deliveryId = harness.mock.inspect.assignDirectly(reasons);
    const onDone = jest.fn();
    await renderWith(harness, <JobScreen deliveryId={deliveryId} onDone={onDone} />);
    await screen.findByText('Head to pickup');
    await screen.findByTestId('job-decline');
    return { harness, deliveryId, onDone };
  }

  it("declines before pickup with one of the Market's reasons and leaves the job", async () => {
    const { harness, deliveryId, onDone } = await openDirect(['vehicle-problem', 'on-break']);
    await press(DECLINE);
    await screen.findByText("Why can't you take this delivery?");
    expect(screen.getByTestId('job-decline-reason-vehicle-problem')).toBeOnTheScreen();
    expect(screen.queryByTestId('job-decline-reason-safety-concern')).toBeNull();
    // No reason yet, no decline; and the pickup slide is gone while the form is open.
    expect(screen.getByTestId('job-decline-submit')).toBeDisabled();
    expect(screen.queryByTestId('job-slide')).toBeNull();

    await press("I'm on a break");
    await press('Decline delivery');
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(harness.mock.inspect.declines()).toEqual([{ deliveryId, reason: 'on-break' }]);
    expect((await harness.api.status()).activeDeliveryId).toBeNull();
  });

  it('can still decline at pickup, and puts the form away on cancel', async () => {
    await openDirect();
    await slide('I have arrived at pickup');
    await screen.findByText('At pickup');
    await press(DECLINE);
    await press('Cancel');
    expect(screen.queryByText("Why can't you take this delivery?")).toBeNull();
    expect(screen.getByTestId('job-decline')).toBeOnTheScreen();
  });

  it('offers no decline once the goods are picked up', async () => {
    const { harness, deliveryId } = await openDirect();
    await harness.api.recordEvent(deliveryId, { type: 'arrived_at_pickup' });
    await harness.api.recordEvent(deliveryId, {
      type: 'picked_up',
      temperatureCelsius: settings.coldChain.chilled.maxCelsius,
    });
    await screen.unmount();
    await renderWith(harness, <JobScreen deliveryId={deliveryId} onDone={jest.fn()} />);
    await screen.findByText('Head to drop-off');
    expect(screen.queryByTestId('job-decline')).toBeNull();
  });

  it('shows the refusal and stays on the job when the decline fails', async () => {
    const { harness, onDone } = await openDirect();
    jest
      .spyOn(harness.api, 'declineDirectAssignment')
      .mockRejectedValueOnce(new ApiError(404, 'dispatch.not-found'))
      .mockRejectedValueOnce(new ApiError(400, 'validation.failed'));
    await press(DECLINE);
    await press('Safety concern');
    await press('Decline delivery');
    await screen.findByText('This delivery is no longer yours to decline. Check with dispatch.');
    await press('Decline delivery');
    await screen.findByText("That reason can't be used here. Choose another.");
    expect(onDone).not.toHaveBeenCalled();
  });
});

it('offers no decline for a delivery the courier accepted from an offer', async () => {
  const harness = await createHarness();
  const deliveryId = await acceptNextOffer(harness);
  await renderWith(harness, <JobScreen deliveryId={deliveryId} onDone={jest.fn()} />);
  await screen.findByText('Head to pickup');
  await waitFor(() => expect(screen.getByTestId('job-slide')).toBeOnTheScreen());
  expect(screen.queryByTestId('job-decline')).toBeNull();
});

it('opens the device map app at the next stop', async () => {
  const harness = await createHarness();
  const deliveryId = await acceptNextOffer(harness);
  await renderWith(harness, <JobScreen deliveryId={deliveryId} onDone={jest.fn()} />);
  await screen.findByText('Head to pickup');
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await press('Navigate');
  const job = await harness.api.job(deliveryId);
  expect(openURL).toHaveBeenCalledWith(expect.stringContaining(`${job.pickup.point!.lat},`));
});
