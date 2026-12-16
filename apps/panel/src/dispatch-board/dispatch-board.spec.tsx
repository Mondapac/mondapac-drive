// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../live-map/map-canvas.tsx', () => ({
  MapCanvas: (props: { deliveries: readonly unknown[] }) => (
    <div data-testid="canvas">{props.deliveries.length} pins</div>
  ),
}));
vi.mock('../live-map/map-stream.ts', () => ({
  MapStream: class {
    start() {}
    stop() {}
  },
}));

import { callApi } from '../api/client.ts';
import { NoticeProvider } from '../ops/notice.tsx';
import { DispatchBoard, type DispatchBoardProps } from './dispatch-board.tsx';
import type { BoardRow, CourierSuggestion } from './model.ts';

const call = vi.mocked(callApi);
const NOW = '2026-12-12T08:00:00.000Z';
const minutes = (n: number) => new Date(Date.parse(NOW) + n * 60_000).toISOString();
const id = (n: number) => `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const ANA = '0190a000-0000-7000-8000-0000000000c1';
const BEN = '0190a000-0000-7000-8000-0000000000c2';

function row(n: number, over: Partial<BoardRow> = {}): BoardRow {
  return {
    id: id(n),
    reference: `ORD-${n}`,
    merchantId: '0190a000-0000-7000-8000-0000000000e1',
    serviceAreaCode: 'area-1',
    status: 'DISPATCHING',
    scheduled: false,
    temperature: 'ambient',
    vehicle: 'car',
    pickupPostcode: '4000',
    dropoffPostcode: '4101',
    courierId: null,
    dueAt: minutes(30),
    job: {
      deliveryId: id(n),
      status: 'OFFERING',
      round: 1,
      opensAt: NOW,
      temperature: 'ambient',
      pickup: { lat: -27.47, lng: 153.02 },
      pendingOffers: [],
      assignment: null,
    },
    pickup: { lat: -27.47, lng: 153.02 },
    dropoff: { lat: -27.5, lng: 153.05 },
    flag: null,
    ...over,
  };
}

const suggestion = (courierId: string, over: Partial<CourierSuggestion> = {}) => ({
  courierId,
  vehicle: 'car' as const,
  coldBox: true,
  distanceMetres: 1200,
  idleSince: NOW,
  declined: false,
  offeredNow: false,
  ...over,
});

const exhausted = (n: number) =>
  row(n, { dueAt: minutes(50), job: { ...row(n).job!, status: 'EXHAUSTED', round: 3 } });

function props(over: Partial<DispatchBoardProps> = {}): DispatchBoardProps {
  return {
    rows: [row(1, { dueAt: minutes(40) }), row(2, { dueAt: minutes(10) }), exhausted(3)],
    settings: { offerTimeoutSeconds: 30, maxRounds: 3, onDemandTargetMinutes: 60 },
    truncated: false,
    readAt: NOW,
    map: {
      baseMap: { kind: 'style', url: 'https://tiles.example/style.json' },
      center: { lat: -27.47, lng: 153.02 },
      zoom: 11,
    },
    courierNames: { [ANA]: 'Ana Courier', [BEN]: 'Ben Courier' },
    merchantNames: { '0190a000-0000-7000-8000-0000000000e1': 'Mondapac' },
    activeCouriers: [
      { accountId: ANA, name: 'Ana Courier' },
      { accountId: BEN, name: 'Ben Courier' },
    ],
    can: { assign: true, cancel: true },
    csrfToken: 'csrf',
    ...over,
  };
}

function show(over: Partial<DispatchBoardProps> = {}) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <NoticeProvider>
        <DispatchBoard {...props(over)} />
      </NoticeProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  // jsdom has no modal <dialog>.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  vi.setSystemTime(new Date(NOW));
  call.mockReset();
  router.refresh.mockReset();
  call.mockImplementation((method, path) =>
    Promise.resolve(
      method === 'GET' && path.endsWith('/couriers')
        ? {
            ok: true as const,
            status: 200,
            body: { couriers: [suggestion(ANA, { declined: true }), suggestion(BEN)] },
          }
        : { ok: true as const, status: 200, body: {} },
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('DispatchBoard (handoff 63)', () => {
  it('shows the queues with counts and the most urgent row first', () => {
    show();
    expect(screen.getByRole('button', { name: 'Unassigned (2)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Exceptions (1)' })).toBeTruthy();
    const list = screen.getByRole('list', { name: 'Deliveries in this queue' });
    const refs = within(list)
      .getAllByText(/^ORD-/)
      .map((node) => node.textContent);
    expect(refs).toEqual(['ORD-2', 'ORD-1']);
    expect(screen.getByText('10 min')).toBeTruthy();
  });

  it('selects a delivery, suggests couriers and assigns one in one click', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /ORD-2/ }));
    const assignBen = await screen.findByRole('button', {
      name: `Assign Ben Courier to delivery ${id(2).slice(-8).toUpperCase()}`,
    });
    expect(call).toHaveBeenCalledWith('GET', `dispatch/admin/deliveries/${id(2)}/couriers`);
    expect(screen.getByText(/declined it/)).toBeTruthy();
    fireEvent.click(assignBen);
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `dispatch/admin/deliveries/${id(2)}/assign`,
        { courierId: BEN, vehicle: 'car' },
        'csrf',
      ),
    );
    expect(router.refresh).toHaveBeenCalled();
  });

  it('opens on the most urgent row, moves with j and k and assigns the best courier with a', async () => {
    show();
    const pressed = (name: RegExp) =>
      screen.getByRole('button', { name }).getAttribute('aria-pressed');
    await screen.findByRole('button', { name: /^Assign Ben Courier/ });
    expect(pressed(/ORD-2/)).toBe('true');
    act(() => {
      fireEvent.keyDown(window, { key: 'j' });
    });
    expect(pressed(/ORD-1/)).toBe('true');
    act(() => {
      fireEvent.keyDown(window, { key: 'k' });
    });
    expect(pressed(/ORD-2/)).toBe('true');
    await screen.findByRole('button', { name: /^Assign Ben Courier/ });
    act(() => {
      fireEvent.keyDown(window, { key: 'a' });
    });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `dispatch/admin/deliveries/${id(2)}/assign`,
        { courierId: BEN, vehicle: 'car' },
        'csrf',
      ),
    );
  });

  it('redispatches ticked exhausted deliveries in bulk and skips the others', async () => {
    show({ rows: [exhausted(3), exhausted(4), row(5, { flag: 'cold-chain-breach' })] });
    fireEvent.click(screen.getByRole('button', { name: 'Exceptions (3)' }));
    for (const n of [3, 4, 5]) {
      const number = id(n).slice(-8).toUpperCase();
      fireEvent.click(
        screen.getByRole('checkbox', { name: `Tick delivery ${number} for a bulk action` }),
      );
    }
    expect(screen.getByText('3 deliveries ticked')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Redispatch ticked (2)' }));
    await waitFor(() => expect(screen.getByText('2 of 2 redispatched.')).toBeTruthy());
    const posts = call.mock.calls.filter(([method]) => method === 'POST').map(([, path]) => path);
    expect(posts).toEqual([
      `dispatch/admin/deliveries/${id(3)}/redispatch`,
      `dispatch/admin/deliveries/${id(4)}/redispatch`,
    ]);
  });

  it('assigns ticked deliveries to one courier with their quoted vehicles', async () => {
    show({ rows: [row(1), row(2, { vehicle: 'van' })] });
    for (const n of [1, 2]) {
      const number = id(n).slice(-8).toUpperCase();
      fireEvent.click(
        screen.getByRole('checkbox', { name: `Tick delivery ${number} for a bulk action` }),
      );
    }
    fireEvent.click(screen.getByRole('button', { name: 'Assign ticked to one courier (2)' }));
    fireEvent.change(screen.getByLabelText('Courier'), { target: { value: ANA } });
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(screen.getByText('2 of 2 assigned.')).toBeTruthy());
    const bodies = call.mock.calls
      .filter(([method]) => method === 'POST')
      .map(([, , body]) => body);
    expect(bodies).toEqual([
      { courierId: ANA, vehicle: 'car' },
      { courierId: ANA, vehicle: 'van' },
    ]);
  });

  it('raises a badge when a delivery enters Exceptions, and clears it on the tab', () => {
    const view = show();
    expect(screen.queryByRole('button', { name: /new exception/ })).toBeNull();
    view.rerender(
      <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
        <NoticeProvider>
          <DispatchBoard
            {...props({ rows: [...props().rows, row(9, { flag: 'cold-chain-breach' })] })}
          />
        </NoticeProvider>
      </NextIntlClientProvider>,
    );
    const badge = screen.getByRole('button', { name: '1 new exception' });
    fireEvent.click(badge);
    expect(screen.queryByRole('button', { name: /new exception/ })).toBeNull();
    expect(screen.getByRole('button', { name: /ORD-9/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('reads the board again every 10 seconds', () => {
    show();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('hides assign and redispatch without the assign key', () => {
    show({ can: { assign: false, cancel: false } });
    fireEvent.click(screen.getByRole('button', { name: 'Exceptions (1)' }));
    expect(screen.queryByRole('button', { name: 'Redispatch' })).toBeNull();
    expect(screen.queryByText('Nearest suitable couriers to pickup')).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  describe('smart dispatch (package 80)', () => {
    const cost = {
      etaMinutes: 6.5,
      etaKind: 'osrm' as const,
      contractorPenalty: 0,
      idleBonus: 2,
      fairnessBonus: 1,
      reliability: 0.5,
      total: 4,
    };
    const smartRow = (kind: 'assisted' | 'shadow', over: Partial<BoardRow['job'] & object> = {}) =>
      row(2, {
        job: {
          ...row(2).job!,
          status: 'WAITING',
          mode: kind === 'assisted' ? 'assisted' : 'automatic',
          modeCause: kind === 'assisted' ? 'area' : 'market',
          manualOnly: false,
          parked: false,
          suggestion: {
            kind,
            courierId: ANA,
            vehicle: 'car',
            action: 'offer',
            etaSeconds: 390,
            cost,
            actualCourierId: kind === 'shadow' ? BEN : null,
            at: NOW,
          },
          ...over,
        },
      });

    it('shows the assisted suggestion with its breakdown and confirms it', async () => {
      show({ rows: [smartRow('assisted')] });
      expect(screen.getAllByText('Assisted: area rule').length).toBeGreaterThan(0);
      expect(screen.getByRole('heading', { name: 'Suggested courier' })).toBeTruthy();
      expect(screen.getByText('Why this courier')).toBeTruthy();
      expect(screen.getByText('Idle bonus')).toBeTruthy();
      expect(screen.getByText('-2 min')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /^Confirm Ana Courier/ }));
      await waitFor(() =>
        expect(call).toHaveBeenCalledWith(
          'POST',
          `dispatch/admin/deliveries/${id(2)}/confirm-suggestion`,
          { courierId: ANA },
          'csrf',
        ),
      );
      expect(router.refresh).toHaveBeenCalled();
    });

    it('says the suggestion changed when the API answers stale', async () => {
      show({ rows: [smartRow('assisted')] });
      call.mockImplementation((_method, path) =>
        Promise.resolve(
          path.endsWith('/confirm-suggestion')
            ? {
                ok: false as const,
                failure: { status: 409, code: 'dispatch.suggestion-stale', message: 'x' },
              }
            : { ok: true as const, status: 200, body: { couriers: [] } },
        ),
      );
      fireEvent.click(screen.getByRole('button', { name: /^Confirm Ana Courier/ }));
      expect(await screen.findByText('The suggestion changed; look again.')).toBeTruthy();
    });

    it('shows a shadow pick as a muted line, never a confirm button', () => {
      show({ rows: [smartRow('shadow')] });
      expect(
        screen.getByText(
          'Smart pick (shadow): Ana Courier, would have offered first; offered first: Ben Courier.',
        ),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^Confirm/ })).toBeNull();
    });

    it('says when the pick carries a delivery now, and what batch matching chose (handoff 82)', () => {
      const shadow = smartRow('shadow').job!.suggestion!;
      show({
        rows: [
          smartRow('shadow', {
            suggestion: {
              ...shadow,
              busy: { kind: 'stacked', detourSeconds: 240 },
              batchCourierId: BEN,
            },
          }),
        ],
      });
      expect(
        screen.getByText(
          'Carries a delivery from the same pickup now: this would be a second order, about 4 min later for the first.',
        ),
      ).toBeTruthy();
      expect(
        screen.getByText('Batch matching would give this delivery to Ben Courier.'),
      ).toBeTruthy();
    });

    it('marks a delivery manual only from its detail', async () => {
      show({ rows: [smartRow('shadow')] });
      fireEvent.click(screen.getByRole('checkbox', { name: 'Manual only' }));
      await waitFor(() =>
        expect(call).toHaveBeenCalledWith(
          'POST',
          `dispatch/admin/deliveries/${id(2)}/manual-only`,
          { manualOnly: true },
          'csrf',
        ),
      );
    });

    it('pauses the Market with a reason and resumes a pause in force', async () => {
      show({
        rows: [smartRow('shadow')],
        pauses: [
          {
            id: 'p1',
            serviceAreaCode: 'area-1',
            reason: 'Storm',
            pausedAt: NOW,
            resumeAt: null,
          },
        ],
      });
      expect(screen.getByText('Automatic dispatch is paused in area-1')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Resume automatic dispatch for area-1' }));
      await waitFor(() =>
        expect(call).toHaveBeenCalledWith('POST', 'dispatch/admin/pauses/p1/resume', {}, 'csrf'),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Pause automatic dispatch' }));
      const dialog = screen.getByRole('dialog', { name: 'Pause automatic dispatch', hidden: true });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Pause', hidden: true }));
      expect(within(dialog).getByText('Enter a reason.')).toBeTruthy();
      fireEvent.change(within(dialog).getByLabelText('Reason'), {
        target: { value: ' Heavy  rain ' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Pause', hidden: true }));
      await waitFor(() =>
        expect(call).toHaveBeenCalledWith(
          'POST',
          'dispatch/admin/pauses',
          { serviceAreaCode: null, reason: 'Heavy rain', resumeAt: null },
          'csrf',
        ),
      );
    });

    it('hides the pause and manual only controls without the assign key', () => {
      show({ rows: [smartRow('assisted')], can: { assign: false, cancel: false } });
      expect(screen.queryByRole('button', { name: 'Pause automatic dispatch' })).toBeNull();
      expect(screen.queryByRole('checkbox', { name: 'Manual only' })).toBeNull();
      expect(screen.queryByRole('button', { name: /^Confirm/ })).toBeNull();
    });
  });
});
