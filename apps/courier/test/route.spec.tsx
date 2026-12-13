import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { createHttpCourierApi, ROUTES } from '../src/api/http-client';
import { courierRoute, type CourierRoute } from '../src/api/schemas';
import { formatTime, shortId } from '../src/domain/format';
import { HomeScreen } from '../src/screens/HomeScreen';
import { RouteScreen } from '../src/screens/RouteScreen';
import { clearSession } from '../src/session/session-store';
import { MARKETS } from './markets';
import { createHarness, renderWith } from './render';

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
beforeEach(() => store.clear());

const ROUTE: CourierRoute = {
  id: 'route-1',
  status: 'RELEASED',
  window: { start: '2026-10-24T09:00:00Z', end: '2026-10-24T11:00:00Z' },
  vehicle: 'ABC123',
  deliveries: 2,
  visits: [
    { deliveryId: 'aaaa1111-x', kind: 'pickup', at: '2026-10-24T09:10:00Z', done: true },
    { deliveryId: 'bbbb2222-y', kind: 'pickup', at: '2026-10-24T09:30:00Z', done: false },
    { deliveryId: 'aaaa1111-x', kind: 'dropoff', at: '2026-10-24T10:00:00Z', done: false },
    { deliveryId: 'bbbb2222-y', kind: 'dropoff', at: '2026-10-24T10:40:00Z', done: false },
  ],
};

describe('route contract', () => {
  it('parses a route and the empty answer', () => {
    expect(courierRoute.parse({ route: ROUTE }).route?.visits).toHaveLength(4);
    expect(courierRoute.parse({ route: null }).route).toBeNull();
    expect(courierRoute.safeParse({ route: { ...ROUTE, status: 'DONE' } }).success).toBe(false);
  });

  it('reads GET dispatch/courier/route through the HTTP adapter', async () => {
    const fetchMock = jest.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ route: ROUTE }), { status: 200 })),
    );
    const original = globalThis.fetch;
    globalThis.fetch = fetchMock as typeof fetch;
    try {
      const api = createHttpCourierApi({
        baseUrl: 'https://api.example.test',
        marketId: 'AU',
        session: { current: () => ({ token: 't', expiresAt: '2030-01-01T00:00:00Z' }) as never },
        activeJob: { current: () => null, remember: async () => {}, forget: async () => {} },
      });
      expect((await api.route())?.id).toBe('route-1');
      const [url] = fetchMock.mock.calls[0] as unknown as [string];
      expect(url).toContain(ROUTES.route);
    } finally {
      globalThis.fetch = original;
      await clearSession();
    }
  });

  it('shortens a delivery id to 8 upper-case characters', () => {
    expect(shortId('aaaa1111-x')).toBe('AAAA1111');
  });
});

describe.each(MARKETS)('route in $marketId', (settings) => {
  it('shows the card on home and opens the route', async () => {
    const harness = await createHarness({ settings });
    harness.mock.inspect.setRoute(ROUTE);
    const onOpenRoute = jest.fn();
    await renderWith(
      harness,
      <HomeScreen
        onOpenJob={jest.fn()}
        onOpenEarnings={jest.fn()}
        onNeedLocation={jest.fn()}
        onOpenRoute={onOpenRoute}
      />,
    );
    await screen.findByTestId('home-route');
    expect(screen.getByTestId('home-route-count')).toHaveTextContent('Deliveries: 2');
    const next = screen.getByTestId('home-route-next');
    expect(next).toHaveAccessibleName(
      `Next: Pick up #BBBB2222 at ${formatTime(ROUTE.visits[1]!.at, settings.locale)}`,
    );
    await fireEvent.press(next);
    await fireEvent.press(screen.getByTestId('home-open-route'));
    expect(onOpenRoute).toHaveBeenCalledTimes(2);
  });

  it('keeps home as it was without a route', async () => {
    const harness = await createHarness({ settings });
    await renderWith(
      harness,
      <HomeScreen onOpenJob={jest.fn()} onOpenEarnings={jest.fn()} onNeedLocation={jest.fn()} />,
    );
    await screen.findByText('You are offline');
    expect(screen.queryByTestId('home-route')).toBeNull();
  });

  it('lists visits in order and opens a delivery', async () => {
    const harness = await createHarness({ settings });
    harness.mock.inspect.setRoute(ROUTE);
    const onOpenJob = jest.fn();
    await renderWith(harness, <RouteScreen onOpenJob={onOpenJob} onBack={jest.fn()} />);
    await screen.findByTestId('route-visit-0');
    expect(
      screen.getAllByText(/^(Pick up|Drop off) #/).map((n) => String(n.props.children)),
    ).toEqual([
      'Pick up #AAAA1111',
      'Pick up #BBBB2222',
      'Drop off #AAAA1111',
      'Drop off #BBBB2222',
    ]);
    expect(screen.getByText('Done')).toBeOnTheScreen();
    expect(screen.getByText('Next')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('route-visit-2'));
    expect(onOpenJob).toHaveBeenCalledWith('aaaa1111-x');
  });

  it('says so when there is no route', async () => {
    const harness = await createHarness({ settings });
    await renderWith(harness, <RouteScreen onOpenJob={jest.fn()} onBack={jest.fn()} />);
    await waitFor(() => expect(screen.getByTestId('route-empty')).toBeOnTheScreen());
  });
});
