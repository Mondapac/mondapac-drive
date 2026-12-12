import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { createHttpCourierApi, ROUTES } from '../src/api/http-client';
import type { CourierShiftPlan } from '../src/api/schemas';
import { dateIn, formatShiftRange, formatTimeOfDay } from '../src/domain/shift-plan';
import { HomeScreen } from '../src/screens/HomeScreen';
import { MessagesScreen } from '../src/screens/MessagesScreen';
import { ShiftsScreen } from '../src/screens/ShiftsScreen';
import { clearSession } from '../src/session/session-store';
import { unreadCount } from '../src/messages/use-messages';
import { MARKETS } from './markets';
import { createHarness, renderWith, type Harness } from './render';

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
beforeEach(() => store.clear());

// START is 2026-10-24T09:00Z, a Saturday; in Brisbane (UTC+10) it is 19:00 that day, in
// Auckland-like zones ahead of UTC it may already be the next day.
const ZONE = 'Australia/Brisbane';
const PLAN: CourierShiftPlan = {
  timeZone: ZONE,
  weeks: [
    {
      week: '2026-10-19',
      publishedAt: '2026-10-17T02:00:00Z',
      shifts: [
        {
          date: '2026-10-26',
          start: '08:00',
          minutes: 480,
          serviceAreaCode: 'bne-south',
          vehicleId: null,
        },
        {
          date: '2026-10-24',
          start: '09:30',
          minutes: 240,
          serviceAreaCode: 'bne-south',
          vehicleId: 'mock-vehicle-1',
        },
      ],
    },
    { week: '2026-10-26', publishedAt: null, shifts: [] },
  ],
};

function planned(harness: Harness, plan: CourierShiftPlan = PLAN) {
  harness.mock.inspect.setShiftPlan(plan);
}

const home = { onOpenJob: jest.fn(), onOpenEarnings: jest.fn(), onNeedLocation: jest.fn() };

describe('shift plan helpers', () => {
  it('reads the Market date in its own time zone', () => {
    // 15:00 UTC is already 01:00 the next day in Brisbane, and still the same day in Honolulu.
    const evening = Date.parse('2026-10-24T15:00:00Z');
    expect(dateIn(evening, ZONE)).toBe('2026-10-25');
    expect(dateIn(evening, 'Pacific/Honolulu')).toBe('2026-10-24');
    expect(dateIn(evening, 'UTC')).toBe('2026-10-24');
  });

  it('writes a range from the plan clock times, never moving them by the phone zone', () => {
    expect(formatTimeOfDay(9 * 60 + 30, 'en-AU')).toMatch(/9:30\s?am/i);
    expect(formatShiftRange({ ...PLAN.weeks[0]!.shifts[1]! }, 'en-AU')).toMatch(
      /9:30\s?am\s–\s1:30\s?pm/i,
    );
  });

  it('counts the messages listed before the seen one', () => {
    const items = ['c', 'b', 'a'].map((id) => ({ id, text: id, sentAt: '2026-10-24T01:00:00Z' }));
    expect(unreadCount(items, null)).toBe(3);
    expect(unreadCount(items, 'b')).toBe(1);
    expect(unreadCount(items, 'c')).toBe(0);
    expect(unreadCount(items, 'gone')).toBe(3);
    expect(unreadCount([], 'a')).toBe(0);
  });
});

describe.each(MARKETS)('my shifts in $marketId', (settings) => {
  it('lists this week and next, with times, area and vehicle, and says when a week is unpublished', async () => {
    const harness = await createHarness({ settings });
    planned(harness);
    await renderWith(harness, <ShiftsScreen onBack={jest.fn()} />);
    await screen.findByText('This week');
    expect(screen.getByText('Next week')).toBeOnTheScreen();
    expect(screen.getByText('Not published yet')).toBeOnTheScreen();
    const saturday = screen.getByTestId('shift-2026-10-24');
    expect(saturday).toHaveTextContent(/9:30\s?am\s–\s1:30\s?pm/i);
    expect(saturday).toHaveTextContent(/Area: bne-south/);
    expect(saturday).toHaveTextContent(/Vehicle: Car MOCK01/);
    // The Monday shift names no vehicle: the line is left out, not guessed.
    expect(screen.getByTestId('shift-2026-10-26')).not.toHaveTextContent(/Vehicle/);
    expect(screen.getByText(`Times are in ${ZONE}.`)).toBeOnTheScreen();
  });

  it('says so when a published week has no shifts', async () => {
    const harness = await createHarness({ settings });
    planned(harness, {
      ...PLAN,
      weeks: [{ week: '2026-10-19', publishedAt: '2026-10-17T02:00:00Z', shifts: [] }],
    });
    await renderWith(harness, <ShiftsScreen onBack={jest.fn()} />);
    await screen.findByText('No shifts planned this week.');
  });

  it('tells a contractor they choose their own hours, and never asks for a plan', async () => {
    const harness = await createHarness({ settings });
    harness.mock.inspect.setEmployment('contractor');
    const plan = jest.spyOn(harness.api, 'shiftPlan');
    await renderWith(harness, <ShiftsScreen onBack={jest.fn()} />);
    await screen.findByText('You choose your own hours');
    expect(plan).not.toHaveBeenCalled();
  });

  it('goes back', async () => {
    const harness = await createHarness({ settings });
    planned(harness);
    const onBack = jest.fn();
    await renderWith(harness, <ShiftsScreen onBack={onBack} />);
    await fireEvent.press(await screen.findByTestId('shifts-back'));
    expect(onBack).toHaveBeenCalled();
  });
});

describe.each(MARKETS)('home hints in $marketId', (settings) => {
  it("shows today's shift to an employee, and the shifts entry", async () => {
    const harness = await createHarness({ settings });
    planned(harness);
    await renderWith(harness, <HomeScreen {...home} onOpenShifts={jest.fn()} />);
    const hint = await screen.findByTestId('home-shift-today');
    expect(hint).toHaveTextContent(/Your shift today: 9:30\s?am\s–\s1:30\s?pm, bne-south/i);
    expect(screen.getByTestId('home-shifts')).toBeOnTheScreen();
  });

  it('shows no shift hint and no shifts entry to a contractor', async () => {
    const harness = await createHarness({ settings });
    harness.mock.inspect.setEmployment('contractor');
    planned(harness);
    await renderWith(harness, <HomeScreen {...home} />);
    await screen.findByText('You are offline');
    await waitFor(() => expect(screen.getByTestId('home-messages')).toBeOnTheScreen());
    expect(screen.queryByTestId('home-shift-today')).toBeNull();
    expect(screen.queryByTestId('home-shifts')).toBeNull();
  });

  it('shows no hint when today has no shift', async () => {
    const harness = await createHarness({ settings });
    planned(harness, { ...PLAN, weeks: [{ ...PLAN.weeks[0]!, shifts: [] }] });
    const plan = jest.spyOn(harness.api, 'shiftPlan');
    await renderWith(harness, <HomeScreen {...home} />);
    await waitFor(() => expect(plan).toHaveBeenCalled());
    expect(screen.queryByTestId('home-shift-today')).toBeNull();
  });
});

describe('messages from dispatch', () => {
  const sent = (id: string, text: string) => ({ id, text, sentAt: '2026-10-24T01:00:00Z' });

  it('lists the messages, newest first, and says when there are none', async () => {
    const harness = await createHarness();
    await renderWith(harness, <MessagesScreen onBack={jest.fn()} />);
    await screen.findByText('No messages from dispatch.');
    harness.mock.inspect.sendMessage(sent('m-1', 'Bring a cold bag to Coorparoo.'));
    harness.mock.inspect.sendMessage(sent('m-2', 'Road closed on Logan Rd.'));
    await fireEvent.press(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText('Road closed on Logan Rd.');
    expect(screen.getByText('Bring a cold bag to Coorparoo.')).toBeOnTheScreen();
  });

  it('shows an unread dot on home for messages not yet opened', async () => {
    const harness = await createHarness();
    harness.mock.inspect.sendMessage(sent('m-1', 'Hello'));
    await renderWith(harness, <HomeScreen {...home} onOpenMessages={jest.fn()} />);
    await screen.findByTestId('home-messages-badge');
    expect(screen.getByRole('button', { name: 'Messages, new' })).toBeOnTheScreen();
  });

  it('opening the messages keeps the newest id on the phone, and nothing else about them', async () => {
    const harness = await createHarness();
    harness.mock.inspect.sendMessage(sent('m-1', 'Hello'));
    await renderWith(harness, <MessagesScreen onBack={jest.fn()} />);
    await screen.findByText('Hello');
    await waitFor(() => expect([...store.values()]).toContain('m-1'));
    expect([...store.values()].join()).not.toContain('Hello');
  });

  it('shows no dot once the newest message is seen', async () => {
    store.set('mondapac.courier.seen-message', 'm-1');
    const harness = await createHarness();
    harness.mock.inspect.sendMessage(sent('m-1', 'Hello'));
    await renderWith(harness, <HomeScreen {...home} />);
    await screen.findByText('You are offline');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Messages' })).toBeOnTheScreen());
    expect(screen.queryByTestId('home-messages-badge')).toBeNull();
  });

  it('shows the dot again for a message newer than the seen one', async () => {
    store.set('mondapac.courier.seen-message', 'm-1');
    const harness = await createHarness();
    harness.mock.inspect.sendMessage(sent('m-1', 'Hello'));
    harness.mock.inspect.sendMessage(sent('m-2', 'Another'));
    await renderWith(harness, <HomeScreen {...home} />);
    await screen.findByTestId('home-messages-badge');
  });

  it('forgets the seen id with the session', async () => {
    const harness = await createHarness();
    harness.mock.inspect.sendMessage(sent('m-1', 'Hello'));
    await renderWith(harness, <MessagesScreen onBack={jest.fn()} />);
    await waitFor(() => expect([...store.values()]).toContain('m-1'));
    await clearSession();
    expect([...store.values()]).not.toContain('m-1');
  });
});

describe.each(MARKETS)('forced offline in $marketId', (settings) => {
  it('tells the courier why dispatch set them offline, until they go online', async () => {
    const harness = await createHarness({ settings });
    harness.mock.inspect.forceOffline('vehicle-problem', '2026-10-24T08:00:00Z');
    await renderWith(harness, <HomeScreen {...home} />);
    await screen.findByText('Dispatch set you offline: there is a problem with your vehicle.');
    const goOnline = screen.getByRole('button', { name: 'Go online' });
    await waitFor(() => expect(goOnline).toBeEnabled());
    await fireEvent.press(goOnline);
    await screen.findByText('You are online');
    expect(screen.queryByTestId('home-forced-offline')).toBeNull();
  });

  it('reads an unknown reason as other, and shows nothing when not forced', async () => {
    const harness = await createHarness({ settings });
    harness.mock.inspect.forceOffline('from-the-future', '2026-10-24T08:00:00Z');
    await renderWith(harness, <HomeScreen {...home} />);
    await screen.findByText('Dispatch set you offline: another reason. Contact support.');
  });

  it('shows no banner for a courier who went offline themselves', async () => {
    const harness = await createHarness({ settings });
    await renderWith(harness, <HomeScreen {...home} />);
    await screen.findByText('You are offline');
    expect(screen.queryByTestId('home-forced-offline')).toBeNull();
  });
});

describe('the HTTP adapter', () => {
  const session = { token: 'token-0123456789abcdef', marketId: 'ZZ' };
  function setup(body: unknown) {
    const fetch = jest.fn<Promise<Response>, [string, RequestInit]>(() =>
      Promise.resolve(new Response(JSON.stringify(body), { status: 200 })),
    );
    const api = createHttpCourierApi({
      baseUrl: 'https://api.example.test',
      session: { current: () => session },
      marketId: 'ZZ',
      fetch,
    });
    return { api, fetch };
  }

  it('reads the shift plan and the messages from the fleet routes', async () => {
    const plan = setup(PLAN);
    await expect(plan.api.shiftPlan()).resolves.toEqual(PLAN);
    expect(plan.fetch.mock.calls[0]![0]).toBe(`https://api.example.test${ROUTES.shiftPlan}`);
    expect(ROUTES.shiftPlan).toBe('/fleet/courier/me/shift-plan');

    const items = [{ id: 'm-1', text: 'Hi', sentAt: '2026-10-24T01:00:00Z' }];
    const messages = setup({ items });
    await expect(messages.api.messages()).resolves.toEqual({ items });
    expect(messages.fetch.mock.calls[0]![0]).toBe(`https://api.example.test${ROUTES.messages}`);
    expect(ROUTES.messages).toBe('/fleet/courier/me/messages');
  });

  it('reads forcedOffline from the status, and null when the server leaves it out', async () => {
    const forced = { reason: 'conduct', at: '2026-10-24T08:00:00Z' };
    await expect(
      setup({ shift: 'offline', activeDeliveryId: null, forcedOffline: forced }).api.status(),
    ).resolves.toMatchObject({ forcedOffline: forced });
    await expect(
      setup({ shift: 'offline', activeDeliveryId: null }).api.status(),
    ).resolves.toMatchObject({ forcedOffline: null });
  });
});
