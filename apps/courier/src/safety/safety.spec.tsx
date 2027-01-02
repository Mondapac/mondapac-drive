import { act, fireEvent, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { MARKETS } from '../../test/markets';
import { acceptNextOffer, createHarness, renderWith, slide, type Harness } from '../../test/render';
import { ApiError } from '../api/client';
import { createHttpCourierApi } from '../api/http-client';
import { t } from '../i18n';
import { HomeScreen } from '../screens/HomeScreen';
import { JobScreen } from '../screens/JobScreen';
import { EMERGENCY_RETRY_MS } from './emergency-store';
import { MOCK_HEARTBEAT_SECONDS } from './mock';
import { SafetyHost } from './SafetyHost';
import { SafetyScreen } from './SafetyScreen';

jest.mock('./position', () => ({
  currentPosition: jest.fn(() => Promise.resolve({ lat: -1.5, lng: 2.5, accuracyMetres: 8 })),
}));

const BEAT_MS = MOCK_HEARTBEAT_SECONDS * 1000;
const here = { lat: -1.5, lng: 2.5, accuracyMetres: 8 };
let openURL: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});
afterEach(() => {
  jest.useRealTimers();
  openURL.mockRestore();
});

const wait = (ms = 100) => act(() => jest.advanceTimersByTimeAsync(ms));
const press = async (name: string) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await wait();
};
const home = (
  <>
    <SafetyHost />
    <HomeScreen onOpenJob={jest.fn()} onOpenEarnings={jest.fn()} onNeedLocation={jest.fn()} />
  </>
);
const job = (deliveryId: string) => (
  <>
    <SafetyHost />
    <JobScreen deliveryId={deliveryId} onDone={jest.fn()} />
  </>
);

async function online(harness: Harness) {
  await harness.api.setShift('online');
  await renderWith(harness, home);
  await wait();
}

async function toDropoff(harness: Harness): Promise<string> {
  const id = await acceptNextOffer(harness);
  await harness.api.recordEvent(id, { type: 'arrived_at_pickup' });
  await harness.api.recordEvent(id, { type: 'picked_up', temperatureCelsius: 3 });
  await harness.api.recordEvent(id, { type: 'arrived_at_dropoff' });
  return id;
}

async function slideForEmergency() {
  await press(t('safety.emergency.button'));
  await slide(t('safety.emergency.slide'));
  await wait(3_000);
}

describe.each(MARKETS)('courier safety in $marketId', (settings) => {
  describe('emergency', () => {
    it('is not offered while offline', async () => {
      const harness = await createHarness({ settings });
      await renderWith(harness, home);
      await wait();
      expect(screen.queryByRole('button', { name: t('safety.emergency.button') })).toBeNull();
    });

    it('confirms, shares the position, then calls the number the API gives', async () => {
      const harness = await createHarness({ settings });
      const read = harness.api.safetyStatus.bind(harness.api);
      harness.api.safetyStatus = async (id) => ({
        ...(await read(id)),
        emergency: { enabled: true, dialNumber: '999' },
      });
      await online(harness);

      await press(t('safety.emergency.button'));
      expect(harness.mock.safety.emergencies).toHaveLength(0);
      expect(openURL).not.toHaveBeenCalled();
      await slide(t('safety.emergency.slide'));
      await wait();

      expect(harness.mock.safety.emergencies).toEqual([{ ...here, deliveryId: null }]);
      expect(openURL).toHaveBeenCalledWith('tel:999');
      expect(screen.getByText(t('safety.emergency.sharing'))).toBeOnTheScreen();
    });

    it('keeps sharing until the courier says they are safe', async () => {
      const harness = await createHarness({ settings });
      await online(harness);
      await slideForEmergency();
      await wait(BEAT_MS);
      expect(harness.mock.safety.heartbeats).toEqual([{ ...here, deliveryId: null }]);

      await press(t('safety.emergency.imSafe'));
      expect(harness.mock.safety.state.openEmergency?.courierSafeAt).not.toBeNull();
      expect(screen.queryByText(t('safety.emergency.sharing'))).toBeNull();
      expect(screen.getByText(t('safety.emergency.markedSafe'))).toBeOnTheScreen();
    });

    it('still calls when the server is unreachable, and sends again', async () => {
      const harness = await createHarness({ settings });
      const send = harness.api.raiseEmergency.bind(harness.api);
      const raise = jest.fn(send).mockRejectedValueOnce(new ApiError(0, 'network.unavailable'));
      harness.api.raiseEmergency = raise;
      await online(harness);
      await press(t('safety.emergency.button'));
      await slide(t('safety.emergency.slide'));
      await wait();

      expect(openURL).toHaveBeenCalledWith('tel:000');
      expect(screen.getByText(t('safety.emergency.unsent'))).toBeOnTheScreen();
      await wait(EMERGENCY_RETRY_MS);
      expect(raise).toHaveBeenCalledTimes(2);
      expect(screen.getByText(t('safety.emergency.sharing'))).toBeOnTheScreen();
    });

    it('calls after a short wait when the send hangs', async () => {
      const harness = await createHarness({ settings });
      harness.api.raiseEmergency = () => new Promise(() => undefined);
      await online(harness);
      await press(t('safety.emergency.button'));
      await slide(t('safety.emergency.slide'));
      await wait(2_500);
      expect(openURL).toHaveBeenCalledWith('tel:000');
    });
  });

  describe('heartbeat', () => {
    it('sends on the interval while on a job', async () => {
      const harness = await createHarness({ settings });
      const id = await acceptNextOffer(harness);
      await renderWith(harness, job(id));
      await wait();
      expect(harness.mock.safety.heartbeats).toHaveLength(0);
      await wait(BEAT_MS);
      await wait(BEAT_MS);
      expect(harness.mock.safety.heartbeats).toEqual([
        { ...here, deliveryId: id },
        { ...here, deliveryId: id },
      ]);
    });

    it('sends nothing when the Market sets it to never, or while idle', async () => {
      const harness = await createHarness({ settings });
      harness.mock.safety.state.heartbeatSeconds = 0;
      const id = await acceptNextOffer(harness);
      await renderWith(harness, job(id));
      await wait(3 * BEAT_MS);
      expect(harness.mock.safety.heartbeats).toHaveLength(0);
    });

    it('asks for the status every minute while idle and online', async () => {
      const harness = await createHarness({ settings });
      const spy = jest.spyOn(harness.api, 'safetyStatus');
      await online(harness);
      const first = spy.mock.calls.length;
      await wait(2 * 60_000 + 100);
      expect(spy.mock.calls.length).toBe(first + 2);
      expect(harness.mock.safety.heartbeats).toHaveLength(0);
    });
  });

  describe('long stop', () => {
    const check = {
      id: 'check-1',
      kind: 'long-stop',
      status: 'checking',
      raisedAt: '2026-10-24T09:00:00Z',
      courierSafeAt: null,
    } as const;

    it("asks, and closes on I'm OK", async () => {
      const harness = await createHarness({ settings });
      harness.mock.safety.state.pendingCheck = check;
      await online(harness);
      expect(screen.getByText(t('safety.longStop.title'))).toBeOnTheScreen();
      await press(t('safety.imOk'));
      expect(harness.mock.safety.state.pendingCheck).toBeNull();
      expect(screen.queryByText(t('safety.longStop.title'))).toBeNull();
    });

    it('takes I need help into the emergency flow', async () => {
      const harness = await createHarness({ settings });
      harness.mock.safety.state.pendingCheck = check;
      await online(harness);
      await press(t('safety.longStop.help'));
      await slide(t('safety.emergency.slide'));
      await wait();
      expect(harness.mock.safety.emergencies).toHaveLength(1);
      expect(openURL).toHaveBeenCalledWith('tel:000');
    });
  });

  describe('check-in timer', () => {
    it('starts at the door, counts down, resets and ends with the delivery', async () => {
      const harness = await createHarness({ settings });
      harness.mock.safety.state.checkInReason = 'night';
      const id = await toDropoff(harness);
      await renderWith(harness, job(id));
      await wait();

      expect(await screen.findByText(t('safety.checkIn.night'))).toBeOnTheScreen();
      expect(screen.getByText(t('safety.checkIn.dueIn', { time: '15:00' }))).toBeOnTheScreen();
      harness.clock.advance(5 * 60_000);
      await wait(1_000);
      expect(screen.getByText(t('safety.checkIn.dueIn', { time: '10:00' }))).toBeOnTheScreen();
      await press(t('safety.imOk'));
      expect(screen.getByText(t('safety.checkIn.dueIn', { time: '15:00' }))).toBeOnTheScreen();

      await fireEvent.changeText(screen.getByLabelText(t('coldChain.label')), '3');
      await fireEvent.changeText(screen.getByLabelText(t('proof.pinLabel')), '1234');
      await press(t('job.deliver'));
      expect(harness.mock.safety.ended).toHaveLength(1);
      expect(harness.mock.safety.activeCheckIn()).toBeNull();
    });

    it('is not started before the drop-off or when not required', async () => {
      const harness = await createHarness({ settings });
      const id = await toDropoff(harness);
      await renderWith(harness, job(id));
      await wait();
      expect(harness.mock.safety.activeCheckIn()).toBeNull();
    });

    it('ends when the delivery is no longer carried', async () => {
      const harness = await createHarness({ settings });
      await harness.api.startCheckIn('gone-delivery');
      await online(harness);
      expect(harness.mock.safety.ended).toHaveLength(1);
    });
  });

  it('reports an issue and blocks the place', async () => {
    const harness = await createHarness({ settings });
    const id = await acceptNextOffer(harness);
    await renderWith(harness, job(id));
    await wait();
    await press(t('safety.report.open'));
    await fireEvent.press(screen.getByRole('radio', { name: t('safety.report.kinds.harassment') }));
    await fireEvent.changeText(screen.getByLabelText(t('safety.report.note')), '  shouted  ');
    await fireEvent.press(screen.getByRole('checkbox', { name: t('safety.report.avoid') }));
    expect(screen.getByText(t('safety.report.avoidNote'))).toBeOnTheScreen();
    const spy = jest.spyOn(harness.api, 'reportSafetyIssue');
    await press(t('safety.report.send'));
    expect(spy).toHaveBeenCalledWith({
      deliveryId: id,
      stop: 'pickup',
      kind: 'harassment',
      note: 'shouted',
      avoid: true,
    });
    expect(screen.getByText(t('safety.report.sent'))).toBeOnTheScreen();
  });

  it('opens the safety settings from home', async () => {
    const harness = await createHarness({ settings });
    await renderWith(harness, home);
    await wait();
    await press(t('safety.settings.open'));
    expect(screen.getByText(t('safety.contact.title'))).toBeOnTheScreen();
    expect(screen.getByText(t('safety.avoids.empty'))).toBeOnTheScreen();
  });

  it('saves and removes the emergency contact, and unblocks a place', async () => {
    const harness = await createHarness({ settings });
    const id = await acceptNextOffer(harness);
    await harness.api.reportSafetyIssue({
      deliveryId: id,
      stop: 'dropoff',
      kind: 'dangerous-animal',
      avoid: true,
    });
    const [blocked] = await harness.api.avoidedPlaces();
    await renderWith(harness, <SafetyScreen onBack={jest.fn()} />);
    await wait();

    await fireEvent.changeText(screen.getByLabelText(t('safety.contact.name')), 'Sam');
    await fireEvent.changeText(screen.getByLabelText(t('safety.contact.phone')), '+00 123 456');
    await press(t('safety.contact.save'));
    expect((await harness.api.safetyStatus(null)).contact).toMatchObject({ name: 'Sam' });
    await press(t('safety.contact.remove'));
    expect((await harness.api.safetyStatus(null)).contact).toBeNull();

    await press(t('safety.avoids.remove', { place: blocked!.place }));
    expect(screen.getByText(t('safety.avoids.empty'))).toBeOnTheScreen();
  });
});

it('calls the safety routes of the contract over HTTP', async () => {
  const calls: string[] = [];
  const api = createHttpCourierApi({
    baseUrl: 'https://api.test',
    marketId: 'ZZ',
    session: { current: () => ({ token: 'token-000000000000', marketId: 'ZZ' }) },
    fetch: (url, init) => {
      calls.push(`${init.method} ${url.replace('https://api.test', '')}`);
      return Promise.resolve(new Response(null, { status: 204 }));
    },
  });
  await api.removeEmergencyContact();
  await api.removeAvoidedPlace('r1');
  for (const call of [
    () => api.safetyStatus('d1'),
    () => api.safetyHeartbeat({ lat: 0, lng: 0 }),
    () => api.raiseEmergency({}),
    () => api.markSafe('a1'),
    () => api.answerCheck('a1'),
    () => api.saveEmergencyContact({ name: 'n', phone: '123' }),
    () => api.startCheckIn('d1'),
    () => api.checkInOk('c1'),
    () => api.endCheckIn('c1'),
    () => api.reportSafetyIssue({ deliveryId: 'd1', stop: 'pickup', kind: 'other', avoid: false }),
    () => api.avoidedPlaces(),
  ]) {
    await expect(call()).rejects.toMatchObject({ code: 'response.invalid' });
  }
  expect(calls).toEqual(
    [
      'DELETE contact',
      'DELETE avoids/r1',
      'GET status?deliveryId=d1',
      'POST heartbeat',
      'POST emergency',
      'POST emergency/a1/safe',
      'POST alerts/a1/ok',
      'PUT contact',
      'POST check-ins',
      'POST check-ins/c1/ok',
      'POST check-ins/c1/end',
      'POST reports',
      'GET avoids',
    ].map((line) => line.replace(' ', ' /safety/courier/')),
  );
});
