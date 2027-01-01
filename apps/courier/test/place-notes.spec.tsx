import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { Linking } from 'react-native';
import { ApiError } from '../src/api/client';
import { createHttpCourierApi } from '../src/api/http-client';
import { t } from '../src/i18n';
import { PositionError, currentPosition } from '../src/place-notes/current-position';
import { noteInput } from '../src/place-notes/NoteForm';
import { PlaceNotes } from '../src/place-notes/PlaceNotes';
import { stopPlace } from '../src/place-notes/schemas';
import { JobScreen } from '../src/screens/JobScreen';
import { MARKETS } from './markets';
import { acceptNextOffer, createHarness, renderWith } from './render';

jest.mock('expo-location', () => ({
  Accuracy: { High: 4 },
  getForegroundPermissionsAsync: jest.fn(),
  getBackgroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const at = (accuracy: number) => () =>
  Promise.resolve({ lat: -1.5, lng: 2.5, accuracyM: accuracy });

const KNOWN = {
  entrance: 'Gate B',
  parking: 'Bay 3',
  accessCode: '9911#',
  pin: { lat: -1.25, lng: 2.25, source: 'learned' as const },
  notes: [{ id: 'n1', body: 'Loud dog', createdAt: '2026-10-20T01:00:00Z', mine: true }],
};

describe.each(MARKETS)('address memory in $marketId', (settings) => {
  async function setup() {
    const harness = await createHarness({ settings });
    const deliveryId = await acceptNextOffer(harness);
    return { harness, deliveryId, places: harness.mock.inspect.places };
  }

  it('shows the place, keeps the code masked until asked, and navigates to the pin', async () => {
    const { harness, deliveryId, places } = await setup();
    places.know(deliveryId, 'pickup', KNOWN);
    places.set({ lowConfidence: true });
    const reveal = jest.spyOn(harness.api, 'revealAccessCode');
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await renderWith(harness, <PlaceNotes deliveryId={deliveryId} stop="pickup" />);

    await screen.findByText('Gate B');
    expect(screen.getByText('Bay 3')).toBeTruthy();
    expect(screen.getByText('Loud dog')).toBeTruthy();
    expect(screen.getByText(t('places.lowConfidence'))).toBeTruthy();
    expect(screen.queryByText('9911#')).toBeNull();
    expect(reveal).not.toHaveBeenCalled();
    await press(t('places.showCode'));
    await screen.findByText('9911#');
    await press(t('places.hideCode'));
    expect(screen.queryByText('9911#')).toBeNull();

    await press(t('places.navigatePin'));
    expect(open).toHaveBeenCalledWith(expect.stringContaining('-1.25,2.25'));
    open.mockRestore();
  });

  it('forgets the revealed code when the card unmounts or the stop changes', async () => {
    const { harness, deliveryId, places } = await setup();
    places.know(deliveryId, 'pickup', KNOWN);
    places.know(deliveryId, 'dropoff', { accessCode: '5555' });
    const card = (stop: 'pickup' | 'dropoff') => <PlaceNotes deliveryId={deliveryId} stop={stop} />;
    await renderWith(harness, card('pickup'));
    await screen.findByText('Gate B');
    await press(t('places.showCode'));
    await screen.findByText('9911#');
    // The form replaces the card: coming back, the code is hidden again.
    await press(t('places.add'));
    await press(t('common.cancel'));
    expect(screen.queryByText('9911#')).toBeNull();
    expect(screen.getByRole('button', { name: t('places.showCode') })).toBeTruthy();
    // The drop-off is not the current stop yet: the server refuses to reveal its code.
    await screen.unmount();
    await renderWith(harness, card('dropoff'));
    await screen.findByText(t('places.accessCode'));
    await press(t('places.showCode'));
    await screen.findByText(t('places.errors.notCurrentStop'));
    expect(screen.queryByText('5555')).toBeNull();
  });

  it('removes a saved code, and says when the note limit is reached', async () => {
    const { harness, deliveryId, places } = await setup();
    places.know(deliveryId, 'pickup', KNOWN);
    const add = jest.spyOn(harness.api, 'addPlaceNote');
    await renderWith(harness, <PlaceNotes deliveryId={deliveryId} stop="pickup" />);
    await screen.findByText('Gate B');
    await press(t('places.add'));
    expect(screen.getByTestId('place-form-code').props.maxLength).toBe(40);
    await press(t('places.form.removeCode'));
    await press(t('places.form.save'));
    await screen.findByRole('button', { name: t('places.add') });
    expect(add).toHaveBeenCalledWith(deliveryId, 'pickup', { accessCode: null });
    expect(screen.queryByRole('button', { name: t('places.showCode') })).toBeNull();

    add.mockRejectedValue(new ApiError(429, 'places.note-limit'));
    await press(t('places.add'));
    await fireEvent.changeText(screen.getByTestId('place-form-note'), 'One more');
    await press(t('places.form.save'));
    await screen.findByText(t('places.errors.noteLimit'));
  });

  it('saves a note and the details, sending only what changed', async () => {
    const { harness, deliveryId, places } = await setup();
    places.know(deliveryId, 'pickup', { entrance: 'Gate B' });
    const add = jest.spyOn(harness.api, 'addPlaceNote');
    await renderWith(harness, <PlaceNotes deliveryId={deliveryId} stop="pickup" />);
    await screen.findByText('Gate B');
    await press(t('places.add'));
    expect(screen.getByRole('button', { name: t('places.form.save') })).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('place-form-entrance'), '');
    await fireEvent.changeText(screen.getByTestId('place-form-code'), '1234');
    await fireEvent.changeText(screen.getByTestId('place-form-note'), '  Ring twice ');
    await press(t('places.form.save'));

    await screen.findByText('Ring twice');
    expect(add).toHaveBeenCalledWith(deliveryId, 'pickup', {
      entrance: null,
      accessCode: '1234',
      body: 'Ring twice',
    });
    expect(screen.queryByText('Gate B')).toBeNull();
  });

  it('keeps what was typed when the save cannot reach the server', async () => {
    const { harness, deliveryId } = await setup();
    jest
      .spyOn(harness.api, 'addPlaceNote')
      .mockRejectedValue(new ApiError(0, 'network.unavailable'));
    await renderWith(harness, <PlaceNotes deliveryId={deliveryId} stop="pickup" />);
    await screen.findByText(t('places.empty'));
    await press(t('places.add'));
    await fireEvent.changeText(screen.getByTestId('place-form-note'), 'Ring twice');
    await press(t('places.form.save'));
    await screen.findByText(t('errors.network'));
    expect(screen.getByTestId('place-form-note').props.value).toBe('Ring twice');
  });

  it('offers no notes or codes where the settings switch them off', async () => {
    const { harness, deliveryId, places } = await setup();
    places.know(deliveryId, 'pickup', KNOWN);
    places.set({ notesEnabled: false, accessCodesEnabled: false });
    await renderWith(harness, <PlaceNotes deliveryId={deliveryId} stop="pickup" />);
    await screen.findByText('Gate B');
    expect(screen.queryByRole('button', { name: t('places.add') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('places.showCode') })).toBeNull();
  });

  it('sends an accurate position as the right spot', async () => {
    const { harness, deliveryId } = await setup();
    const send = jest.spyOn(harness.api, 'correctPlacePin');
    await renderWith(
      harness,
      <PlaceNotes deliveryId={deliveryId} stop="pickup" readPosition={at(8)} />,
    );
    await screen.findByText(t('places.empty'));
    await press(t('places.pinWrong'));
    await screen.findByText(t('places.pinSaved'));
    expect(send).toHaveBeenCalledWith(deliveryId, 'pickup', { lat: -1.5, lng: 2.5 });
  });

  it.each([
    ['places.pin-inaccurate', 'places.errors.inaccurate'],
    ['places.position-unknown', 'places.errors.positionUnknown'],
    ['places.pin-position-mismatch', 'places.errors.positionMismatch'],
    ['places.pin-too-far', 'places.errors.tooFar'],
  ] as const)('shows the server refusal %s', async (code, message) => {
    const { harness, deliveryId, places } = await setup();
    places.set({ pinRefusal: code });
    await renderWith(
      harness,
      <PlaceNotes deliveryId={deliveryId} stop="pickup" readPosition={at(8)} />,
    );
    await screen.findByText(t('places.empty'));
    await press(t('places.pinWrong'));
    await screen.findByText(t(message));
    expect(screen.queryByText(t('places.pinSaved'))).toBeNull();
  });

  it('refuses a poor fix on the phone, without sending it', async () => {
    const { harness, deliveryId } = await setup();
    const send = jest.spyOn(harness.api, 'correctPlacePin');
    await renderWith(
      harness,
      <PlaceNotes
        deliveryId={deliveryId}
        stop="pickup"
        readPosition={() => Promise.reject(new PositionError('inaccurate'))}
      />,
    );
    await screen.findByText(t('places.empty'));
    await press(t('places.pinWrong'));
    await screen.findByText(t('places.errors.inaccurate'));
    expect(send).not.toHaveBeenCalled();
  });

  it('counts down the automatic arrival and hides it when the time is up', async () => {
    jest.useFakeTimers();
    try {
      const { harness, deliveryId, places } = await setup();
      places.arrive(deliveryId, 'pickup', 90);
      await renderWith(harness, <PlaceNotes deliveryId={deliveryId} stop="pickup" />);
      await screen.findByText(t('places.arrival.timeLeft', { time: '1:30' }));
      harness.clock.advance(31_000);
      await act(() => jest.advanceTimersByTimeAsync(1_000));
      expect(screen.getByText(t('places.arrival.timeLeft', { time: '0:59' }))).toBeTruthy();
      harness.clock.advance(60_000);
      await act(() => jest.advanceTimersByTimeAsync(1_000));
      expect(screen.queryByText(t('places.arrival.title'))).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('undoes an automatic arrival and the job goes back a step', async () => {
    const { harness, deliveryId, places } = await setup();
    places.arrive(deliveryId, 'pickup', 120);
    await renderWith(harness, <JobScreen deliveryId={deliveryId} onDone={jest.fn()} />);
    await screen.findByText(t('job.status.AT_PICKUP'));
    await screen.findByText(t('places.arrival.title'));
    await press(t('places.arrival.undo'));
    await screen.findByText(t('job.status.ASSIGNED'));
    await waitFor(() => expect(screen.queryByText(t('places.arrival.title'))).toBeNull());
  });

  it('says why an undo was refused', async () => {
    const { harness, deliveryId, places } = await setup();
    places.arrive(deliveryId, 'pickup', 120);
    await renderWith(harness, <PlaceNotes deliveryId={deliveryId} stop="pickup" />);
    await screen.findByText(t('places.arrival.title'));
    harness.clock.advance(121_000);
    await press(t('places.arrival.undo'));
    await screen.findByText(t('places.errors.undoExpired'));
  });

  it('does not block the job when the details cannot be loaded', async () => {
    const { harness, deliveryId } = await setup();
    const load = jest.spyOn(harness.api, 'stopPlace').mockRejectedValue(new Error('offline'));
    await renderWith(harness, <JobScreen deliveryId={deliveryId} onDone={jest.fn()} />);
    await screen.findByText(t('places.unavailable'));
    expect(screen.getByRole('button', { name: t('job.arrivedAtPickup') })).toBeTruthy();
    load.mockRestore();
    await press(t('common.retry'));
    await screen.findByText(t('places.empty'));
  });
});

describe('the note form input', () => {
  it('is empty when nothing changed', () => {
    const before = { entrance: 'a', parking: '', accessCode: '' };
    expect(noteInput(before, { ...before, entrance: ' a ', body: ' ' })).toEqual({});
  });
});

describe('the device position', () => {
  const fix = (accuracy: number | null) => {
    jest
      .mocked(Location.getForegroundPermissionsAsync)
      .mockResolvedValue({ granted: true } as never);
    jest
      .mocked(Location.getCurrentPositionAsync)
      .mockResolvedValue({ coords: { latitude: 1, longitude: 2, accuracy } } as never);
  };

  it('is taken with its accuracy', async () => {
    fix(12.4);
    await expect(currentPosition()).resolves.toEqual({ lat: 1, lng: 2, accuracyM: 12 });
  });

  it.each([null, 500])('is refused at accuracy %s', async (accuracy) => {
    fix(accuracy);
    await expect(currentPosition()).rejects.toMatchObject({ problem: 'inaccurate' });
  });

  it('needs location permission', async () => {
    jest
      .mocked(Location.getForegroundPermissionsAsync)
      .mockResolvedValue({ granted: false } as never);
    await expect(currentPosition()).rejects.toMatchObject({ problem: 'denied' });
  });
});

describe('the places routes over HTTP', () => {
  const answer = {
    stop: 'dropoff',
    place: null,
    lowConfidence: false,
    notesEnabled: true,
    accessCodesEnabled: true,
    maxNoteLength: 280,
    autoArrival: { mode: 'shadow', arrivedAt: null, undoUntil: null },
  };

  function client(body: unknown) {
    const fetch = jest.fn<Promise<Response>, [string, RequestInit]>(() =>
      Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: {} })),
    );
    const api = createHttpCourierApi({
      baseUrl: 'https://api.test',
      marketId: 'ZZ',
      session: { current: () => ({ token: 'token-0000000000000000', marketId: 'ZZ' }) },
      fetch,
    });
    return { api, fetch };
  }

  it('calls the contract paths', async () => {
    const { api, fetch } = client(answer);
    await api.stopPlace('d1', 'dropoff');
    await api.addPlaceNote('d1', 'dropoff', { body: 'x' });
    await api.correctPlacePin('d1', 'dropoff', { lat: 1, lng: 2, accuracyM: 3 });
    await api.undoAutoArrival('d1', 'dropoff');
    const base = 'https://api.test/places/courier/deliveries/d1/stops/dropoff';
    expect(fetch.mock.calls.map(([url, init]) => `${init.method} ${url}`)).toEqual([
      `GET ${base}`,
      `POST ${base}/notes`,
      `POST ${base}/pin`,
      `POST ${base}/arrival/undo`,
    ]);

    const reveal = client({ accessCode: '12#' });
    await expect(reveal.api.revealAccessCode('d1', 'dropoff')).resolves.toEqual({
      accessCode: '12#',
    });
    expect(reveal.fetch.mock.calls[0]![0]).toBe(`${base}/access-code/reveal`);
  });

  it('refuses an answer of the wrong shape', async () => {
    const { api } = client({ ...answer, autoArrival: { mode: 'auto' } });
    await expect(api.stopPlace('d1', 'dropoff')).rejects.toMatchObject({
      code: 'response.invalid',
    });
    expect(stopPlace.safeParse(answer).success).toBe(true);
  });
});
