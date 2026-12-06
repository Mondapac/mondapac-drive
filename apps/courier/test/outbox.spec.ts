import * as FileSystem from 'expo-file-system';
import { ApiError, type CourierApi } from '../src/api/client';
import { createMockCourierApi } from '../src/api/mock/mock-client';
import {
  alreadyApplied,
  backoffMs,
  createOutbox,
  retryable,
  shownStatus,
  type OutboxEntry,
} from '../src/outbox/outbox';
import {
  deviceOutboxStorage,
  memoryOutboxStorage,
  purgeOutboxPhotos,
} from '../src/outbox/outbox-store';
import { fakeClock } from '../src/platform/clock/clock';
import { START } from './render';

const { __files: deviceFiles } = FileSystem as unknown as { __files: Set<string> };
const offline = () => Promise.reject(new ApiError(0, 'network.unavailable'));

beforeEach(() => deviceFiles.clear());

async function setUp(initial: readonly OutboxEntry[] = []) {
  const clock = fakeClock(START);
  const mock = createMockCourierApi({ clock });
  await mock.api.signIn({ email: 'courier@example.test', password: 'secret-1' });
  await mock.api.setShift('online');
  const offer = await mock.api.currentOffer();
  const { deliveryId } = await mock.api.acceptOffer(offer!.id);
  const api: CourierApi = { ...mock.api };
  const storage = memoryOutboxStorage(initial);
  const onSessionRejected = jest.fn();
  const outbox = createOutbox({ api, clock, storage, onSessionRejected });
  await outbox.restore();
  return { clock, mock, api, storage, outbox, deliveryId, onSessionRejected };
}

describe('outbox', () => {
  it('retries only failures that may pass later', () => {
    expect(retryable(new ApiError(0, 'network.unavailable'))).toBe(true);
    expect(retryable(new ApiError(503, 'http.error'))).toBe(true);
    expect(retryable(new ApiError(429, 'request.throttled'))).toBe(true);
    expect(retryable(new ApiError(409, 'delivery.invalid-transition'))).toBe(false);
    expect(retryable(new ApiError(401, 'session.expired'))).toBe(false);
    expect(retryable(new Error('boom'))).toBe(false);
    expect([1, 2, 3, 4, 5, 9].map(backoffMs)).toEqual([
      5_000, 10_000, 20_000, 40_000, 60_000, 60_000,
    ]);
  });

  it('shows waiting updates as done and knows when the server already has one', () => {
    const waiting = [
      { deliveryId: 'd', event: { type: 'arrived_at_pickup' }, queuedAt: 0, attempts: 0 },
      { deliveryId: 'd', event: { type: 'picked_up' }, queuedAt: 0, attempts: 0 },
    ] as const;
    expect(shownStatus('ASSIGNED', waiting)).toBe('PICKED_UP');
    expect(shownStatus('ASSIGNED', [])).toBe('ASSIGNED');
    expect(alreadyApplied('PICKED_UP', 'arrived_at_pickup')).toBe(true);
    expect(alreadyApplied('AT_PICKUP', 'picked_up')).toBe(false);
    expect(alreadyApplied('DELIVERED', 'arrived_at_dropoff')).toBe(true);
    expect(alreadyApplied('DELIVERY_FAILED', 'delivered')).toBe(false);
    expect(alreadyApplied('CANCELLED', 'arrived_at_pickup')).toBe(false);
  });

  it('keeps updates made without signal and sends them in order once the server answers', async () => {
    const { api, mock, outbox, deliveryId, storage, clock } = await setUp();
    const down = jest.spyOn(api, 'recordEvent').mockImplementation(offline);
    await outbox.enqueue(deliveryId, { type: 'arrived_at_pickup' });
    await outbox.enqueue(deliveryId, { type: 'picked_up', temperatureCelsius: 3 });
    // The same update twice is queued once (a double tap, or a retry of the screen).
    await outbox.enqueue(deliveryId, { type: 'arrived_at_pickup' });
    expect(storage.saved()).toHaveLength(2);

    await outbox.drain();
    expect(outbox.snapshot().entries[0]?.attempts).toBe(1);
    expect(outbox.snapshot().retryAt).toBe(clock.now() + 5_000);
    await outbox.drain();
    expect(outbox.snapshot().retryAt).toBe(clock.now() + 10_000);
    expect(mock.inspect.events()).toEqual([]);

    down.mockRestore();
    await outbox.drain();
    expect(mock.inspect.events().map((entry) => entry.event)).toEqual([
      { type: 'arrived_at_pickup' },
      { type: 'picked_up', temperatureCelsius: 3 },
    ]);
    expect(outbox.snapshot()).toMatchObject({ entries: [], retryAt: null, refusals: [] });
    expect(storage.saved()).toEqual([]);
  });

  it('counts a repeat the server already has as sent', async () => {
    const { api, outbox, deliveryId, mock } = await setUp();
    // The first send arrived but its answer was lost: the server is already at pickup.
    await api.recordEvent(deliveryId, { type: 'arrived_at_pickup' });
    await outbox.enqueue(deliveryId, { type: 'arrived_at_pickup' });
    await outbox.drain();
    expect(outbox.snapshot().entries).toEqual([]);
    expect(outbox.snapshot().refusals).toEqual([]);
    expect(mock.inspect.events()).toHaveLength(1);
  });

  it('drops a refused update with the ones after it and reports the refusal', async () => {
    const { api, outbox, deliveryId } = await setUp();
    jest
      .spyOn(api, 'recordEvent')
      .mockImplementation(() => Promise.reject(new ApiError(422, 'cold-chain.breach')));
    await outbox.enqueue(deliveryId, { type: 'picked_up', temperatureCelsius: 30 });
    await outbox.enqueue(deliveryId, { type: 'arrived_at_dropoff' });
    await outbox.drain();
    expect(outbox.snapshot().entries).toEqual([]);
    expect(outbox.snapshot().refusals).toEqual([
      { deliveryId, error: new ApiError(422, 'cold-chain.breach') },
    ]);
    outbox.dismiss(deliveryId);
    expect(outbox.snapshot().refusals).toEqual([]);
  });

  it('signs out when the server rejects the session, and keeps the update', async () => {
    const { api, outbox, deliveryId, onSessionRejected } = await setUp();
    jest
      .spyOn(api, 'recordEvent')
      .mockImplementation(() => Promise.reject(new ApiError(401, 'session.expired')));
    await outbox.enqueue(deliveryId, { type: 'arrived_at_pickup' });
    await outbox.drain();
    expect(onSessionRejected).toHaveBeenCalledTimes(1);
    expect(outbox.snapshot().entries).toHaveLength(1);
  });

  it('uploads a waiting photo, forgets the file, then records the delivery', async () => {
    const { api, mock, outbox, deliveryId, storage } = await setUp();
    for (const type of ['arrived_at_pickup', 'picked_up', 'arrived_at_dropoff'] as const) {
      await api.recordEvent(
        deliveryId,
        type === 'picked_up' ? { type, temperatureCelsius: 3 } : { type },
      );
    }
    deviceFiles.add('file:///photo.jpg');
    const down = jest.spyOn(api, 'uploadProofPhoto').mockImplementation(offline);
    await outbox.enqueue(deliveryId, {
      type: 'delivered',
      proof: { kind: 'photo-file', file: { uri: 'file:///photo.jpg', mimeType: 'image/jpeg' } },
      temperatureCelsius: 3,
    });
    await outbox.drain();
    expect(deviceFiles.has('file:///photo.jpg')).toBe(true);

    down.mockRestore();
    await outbox.drain();
    expect(mock.inspect.events().at(-1)?.event).toEqual({
      type: 'delivered',
      temperatureCelsius: 3,
      proof: { kind: 'photo', photoRef: `mock/proof/${deliveryId}.jpg` },
    });
    // Security L2: the photo is gone once uploaded.
    expect(deviceFiles.size).toBe(0);
    expect(storage.saved()).toEqual([]);
  });

  it('keeps the uploaded reference, not the file, when the record step fails', async () => {
    const { api, outbox, deliveryId, storage } = await setUp();
    deviceFiles.add('file:///photo.jpg');
    jest.spyOn(api, 'recordEvent').mockImplementation(offline);
    await outbox.enqueue(deliveryId, {
      type: 'delivered',
      proof: { kind: 'photo-file', file: { uri: 'file:///photo.jpg', mimeType: 'image/jpeg' } },
    });
    await outbox.drain();
    expect(deviceFiles.size).toBe(0);
    expect(storage.saved()[0]?.event).toEqual({
      type: 'delivered',
      proof: { kind: 'photo', photoRef: `mock/proof/${deliveryId}.jpg` },
    });
  });

  it('asks for a new photo when the phone evicted the waiting one', async () => {
    const { outbox, deliveryId, mock } = await setUp();
    await outbox.enqueue(deliveryId, {
      type: 'delivered',
      proof: { kind: 'photo-file', file: { uri: 'file:///gone.jpg', mimeType: 'image/jpeg' } },
    });
    await outbox.drain();
    expect(outbox.snapshot().entries).toEqual([]);
    expect(outbox.snapshot().refusals[0]?.error.code).toBe('delivery.proof-photo-unknown');
    expect(mock.inspect.events()).toEqual([]);
  });

  it('forgets a send still in flight when the courier signs out', async () => {
    const { api, outbox, deliveryId, mock, onSessionRejected } = await setUp();
    let answer: (value: void) => void = () => undefined;
    deviceFiles.add('file:///photo.jpg');
    jest.spyOn(api, 'uploadProofPhoto').mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = () => resolve({ photoRef: 'late-ref' });
        }),
    );
    const record = jest.spyOn(api, 'recordEvent');
    await outbox.enqueue(deliveryId, {
      type: 'delivered',
      proof: { kind: 'photo-file', file: { uri: 'file:///photo.jpg', mimeType: 'image/jpeg' } },
    });
    const running = outbox.drain();
    await outbox.clear();
    answer();
    await running;
    // Nothing more goes out under whoever signs in next, and nothing is kept.
    expect(record).not.toHaveBeenCalled();
    expect(onSessionRejected).not.toHaveBeenCalled();
    expect(outbox.snapshot()).toMatchObject({ entries: [], refusals: [] });
    expect(mock.inspect.events()).toEqual([]);
  });

  it('starts from the queue kept by the last run and empties it at sign-out', async () => {
    deviceFiles.add('file:///kept.jpg');
    const kept: OutboxEntry[] = [
      {
        deliveryId: 'mock-delivery-1',
        event: {
          type: 'delivered',
          proof: { kind: 'photo-file', file: { uri: 'file:///kept.jpg', mimeType: 'image/jpeg' } },
        },
        queuedAt: START,
        attempts: 3,
      },
    ];
    const { outbox, storage } = await setUp(kept);
    expect(outbox.snapshot().entries).toEqual(kept);
    expect(outbox.snapshot().retryAt).toBe(START);
    await outbox.clear();
    expect(storage.saved()).toEqual([]);
    expect(deviceFiles.size).toBe(0);
  });
});

describe('outbox on the device', () => {
  const { __store: keystore } = jest.requireMock<{ __store: Map<string, string> }>(
    'expo-secure-store',
  );
  it('keeps the queue in the keystore and the photo out of the swept cache', async () => {
    deviceFiles.add('file:///cache/ImageManipulator/proof.jpg');
    const kept = deviceOutboxStorage.keepPhoto({
      uri: 'file:///cache/ImageManipulator/proof.jpg',
      mimeType: 'image/jpeg',
    });
    expect(kept.uri).toBe('file:///cache/outbox-photos/proof.jpg');
    expect([...deviceFiles]).toEqual([kept.uri]);

    const entry: OutboxEntry = {
      deliveryId: 'mock-delivery-1',
      event: { type: 'delivered', proof: { kind: 'photo-file', file: kept } },
      queuedAt: START,
      attempts: 0,
    };
    await deviceOutboxStorage.save([entry]);
    expect(await deviceOutboxStorage.load()).toEqual([entry]);
    await deviceOutboxStorage.save([]);
    expect(keystore.has('mondapac.courier.outbox')).toBe(false);

    purgeOutboxPhotos();
    expect(deviceFiles.size).toBe(0);
  });

  it('drops a stored queue it cannot read', async () => {
    keystore.set('mondapac.courier.outbox', '{"not":"a queue"}');
    expect(await deviceOutboxStorage.load()).toEqual([]);
    keystore.set('mondapac.courier.outbox', 'not json');
    expect(await deviceOutboxStorage.load()).toEqual([]);
    keystore.delete('mondapac.courier.outbox');
  });
});
