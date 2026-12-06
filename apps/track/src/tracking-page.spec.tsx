// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from './i18n/en.ts';
import type { TrackingView } from './model.ts';
import { TEST_MARKETS } from './test-markets.ts';
import { TrackingPage } from './tracking-page.tsx';
import { Unavailable } from './unavailable.tsx';

// MapLibre needs WebGL; the map is replaced by what it would draw.
vi.mock('./courier-map.tsx', () => ({
  CourierMap: (props: { courier: { lat: number; lng: number } }) => (
    <div data-testid="map">
      dot {props.courier.lat},{props.courier.lng}
    </div>
  ),
}));

/** A stand-in EventSource the test drives by hand. */
class FakeStream {
  static last: FakeStream | undefined;
  readonly listeners = new Map<string, (event: MessageEvent<string>) => void>();
  onerror: (() => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    FakeStream.last = this;
  }
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    this.listeners.set(type, listener);
  }
  close() {
    this.closed = true;
  }
  send(type: string, data: unknown) {
    act(() => this.listeners.get(type)?.({ data: JSON.stringify(data) } as MessageEvent<string>));
  }
}

const TOKEN = 'A'.repeat(43);
const NOW = Date.UTC(2026, 11, 6, 1, 2, 0);
const recordedAt = new Date(NOW - 10_000).toISOString();

afterEach(() => {
  cleanup();
  FakeStream.last = undefined;
});

describe.each(TEST_MARKETS)('the tracking page in market $code', (market) => {
  const show = (view: Partial<TrackingView>, map = true) =>
    render(
      <TrackingPage
        token={TOKEN}
        initial={{ phase: 'awaiting_courier', supportPhone: market.supportPhone, ...view }}
        messages={en}
        locale={market.locale}
        timeZone={market.timeZone}
        map={map ? { styleUrl: 'https://tiles.example.com/style.json', zoom: 14 } : null}
        openStream={(url) => new FakeStream(url) as unknown as EventSource}
        now={() => NOW}
      />,
    );
  const running = { reference: 'MP-1001', pinDigits: market.pinDigits };

  it('booked: finding a courier, the order, the timeline, the PIN hint and support', () => {
    show({ phase: 'awaiting_courier', ...running });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Finding a courier');
    expect(screen.getByText('Order MP-1001')).toBeTruthy();
    expect(screen.getByText(en.etaUnknown)).toBeTruthy();
    expect(screen.getByText(new RegExp(`${market.pinDigits}-digit delivery PIN`))).toBeTruthy();
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain('Booked');
    const call = screen.getByRole('link');
    expect(call.getAttribute('href')).toBe(`tel:${market.supportPhone}`);
    expect(screen.queryByTestId('map')).toBeNull();
    expect(FakeStream.last?.url).toBe(`/t/${TOKEN}/live`);
  });

  it("assigned: the courier's first name and vehicle, but no map before pickup", () => {
    show({ phase: 'heading_to_pickup', courierFirstName: 'Amina', vehicle: 'car', ...running });
    expect(screen.getByText('Amina is delivering by car')).toBeTruthy();
    expect(screen.queryByTestId('map')).toBeNull();
  });

  it('picked up: the arrival window in the Market time zone and the live dot', () => {
    show({
      phase: 'on_the_way',
      courierFirstName: 'Amina',
      vehicle: 'motorbike',
      etaSeconds: 13 * 60,
      courier: { lat: -27.4812, lng: 153.0299, recordedAt },
      ...running,
    });
    const time = new Intl.DateTimeFormat(market.locale, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: market.timeZone,
    });
    const from = time.format(Date.UTC(2026, 11, 6, 1, 15));
    const to = time.format(Date.UTC(2026, 11, 6, 1, 25));
    expect(screen.getByText(`Arriving between ${from} and ${to}`)).toBeTruthy();
    expect(screen.getByTestId('map').textContent).toBe('dot -27.4812,153.0299');
    expect(screen.getByText('Live')).toBeTruthy();
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain('Picked up');
  });

  it('en route without a map provider: the list fallback', () => {
    show(
      {
        phase: 'arriving',
        vehicle: 'van',
        etaSeconds: 60,
        courier: { lat: 1, lng: 2, recordedAt },
      },
      false,
    );
    expect(screen.getByText(en.listFallback)).toBeTruthy();
    expect(screen.queryByTestId('map')).toBeNull();
    expect(screen.getByText('Your courier is delivering by van')).toBeTruthy();
  });

  it('moves live and closes the channel at delivered, which shows no courier and no PIN', () => {
    show({
      phase: 'on_the_way',
      courierFirstName: 'Amina',
      vehicle: 'car',
      etaSeconds: 600,
      courier: { lat: 1, lng: 2, recordedAt },
      ...running,
    });
    const stream = FakeStream.last!;
    stream.send('view', {
      phase: 'arriving',
      supportPhone: market.supportPhone,
      courier: { lat: 1.0001, lng: 2, recordedAt },
      etaSeconds: 60,
    });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Arriving now');
    expect(screen.getByTestId('map').textContent).toBe('dot 1.0001,2');
    stream.send('view', {
      phase: 'delivered',
      reference: 'MP-1001',
      supportPhone: market.supportPhone,
    });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Delivered');
    expect(screen.getByText(en.outcome.delivered)).toBeTruthy();
    expect(screen.queryByTestId('map')).toBeNull();
    expect(screen.queryByText(/Amina/)).toBeNull();
    expect(screen.queryByText(/delivery PIN/)).toBeNull();
    expect(stream.closed).toBe(true);
  });

  it('failed: the outcome, no timeline, and no live channel', () => {
    show({ phase: 'not_delivered', reference: 'MP-1001' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Not delivered');
    expect(screen.getByText(en.outcome.not_delivered)).toBeTruthy();
    expect(document.querySelector('ol')).toBeNull();
    expect(FakeStream.last).toBeUndefined();
  });

  it('cancelled: the outcome only', () => {
    show({ phase: 'cancelled' });
    expect(screen.getByText(en.outcome.cancelled)).toBeTruthy();
  });

  it('a link that expires while open says so and stops listening', () => {
    show({ phase: 'heading_to_pickup', ...running });
    FakeStream.last!.send('end', { code: 'unavailable' });
    expect(screen.getByText(en.unavailableTitle)).toBeTruthy();
    expect(FakeStream.last!.closed).toBe(true);
  });
});

describe('the unavailable page', () => {
  it('reads the same for an unknown and an expired link', () => {
    render(<Unavailable messages={en} kind="link" />);
    expect(screen.getByRole('heading').textContent).toBe(en.unavailableTitle);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
