// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { NoticeProvider } from '../ops/notice.tsx';
import { CreateZoneButton, ResolveButton, ReviewReportButton } from './actions.tsx';
import { AlertsTable } from './alerts-table.tsx';
import { SAFETY_POLL_MILLISECONDS, SafetyPoll } from './safety-poll.tsx';
import type { AdminAlert } from './types.ts';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-0000000000aa';

const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" timeZone="Pacific/Auckland" messages={messages}>
      <NoticeProvider>{node}</NoticeProvider>
    </NextIntlClientProvider>,
  );
const button = (name: string) => screen.getAllByRole('button', { name }).at(-1)!;
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  call.mockResolvedValue({ ok: true, status: 200, body: {} });
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('resolving an alert', () => {
  it('needs a note before it sends', async () => {
    wrap(<ResolveButton alertId={ID} csrfToken="csrf-1" />);
    fireEvent.click(button('Resolve'));
    fireEvent.click(button('Resolve alert'));
    expect(screen.getByText('Write what happened before resolving.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    type('What happened', '  Called, they are fine. ');
    fireEvent.click(button('Resolve alert'));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `safety/admin/alerts/${ID}/resolve`,
      { note: 'Called, they are fine.' },
      'csrf-1',
    );
  });
});

describe('reviewing a report', () => {
  it('sends the decision, the flag and the note', async () => {
    wrap(<ReviewReportButton reportId={ID} name="Review: Sam" csrfToken="csrf-1" />);
    fireEvent.click(button('Review: Sam'));
    expect(screen.getByText("Neither decision affects the courier's ranking or pay.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Flag this place/));
    fireEvent.click(button('Save review'));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `safety/admin/reports/${ID}/review`,
      { decision: 'reviewed', flagPlace: true, note: null },
      'csrf-1',
    );
  });
});

describe('marking an area unsafe', () => {
  const show = (areas: readonly string[]) =>
    wrap(
      <CreateZoneButton
        areas={areas}
        now="2027-01-01T02:30"
        timeZone="Pacific/Auckland"
        csrfToken="csrf-1"
      />,
    );

  it('sends a service area with a local end time', async () => {
    show(['zz-central']);
    fireEvent.click(button('Mark area unsafe'));
    type('Reason', 'Flooding');
    type('Until', '2027-01-01T09:00');
    fireEvent.click(button('Create zone'));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      'safety/admin/zones',
      { serviceAreaCode: 'zz-central', reason: 'Flooding', until: '2027-01-01T09:00' },
      'csrf-1',
    );
  });

  it('offers a circle only without areas, and refuses bad values and a past time', async () => {
    show([]);
    fireEvent.click(button('Mark area unsafe'));
    type('Latitude', '200');
    type('Until', '2027-01-01T01:00');
    fireEvent.click(button('Create zone'));
    expect(screen.getByText('Enter a latitude from -90 to 90.')).toBeTruthy();
    expect(screen.getByText('Choose a time later than now.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    type('Latitude', '-36.85');
    type('Longitude', '174.76');
    type('Radius in metres', '400');
    type('Reason', 'Protest');
    type('Until', '2027-01-01T05:00');
    fireEvent.click(button('Create zone'));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]![2]).toEqual({
      center: { lat: -36.85, lng: 174.76 },
      radiusMetres: 400,
      reason: 'Protest',
      until: '2027-01-01T05:00',
    });
  });
});

describe('alert list', () => {
  const alert = (over: Partial<AdminAlert>): AdminAlert => ({
    id: ID,
    kind: 'long-stop',
    status: 'open',
    shadow: false,
    courierId: 'c1',
    deliveryId: null,
    raisedAt: '2026-12-31T13:00:00Z',
    lastPoint: null,
    courierSafeAt: null,
    acknowledgedBy: null,
    acknowledgedAt: null,
    resolvedBy: null,
    resolvedAt: null,
    resolutionNote: null,
    notifiedAt: null,
    ...over,
  });
  const show = (canOpen: boolean) =>
    wrap(
      <AlertsTable
        alerts={[alert({}), alert({ id: 'b', kind: 'emergency', courierId: 'c2' })]}
        couriers={new Map([['c2', 'Noor Haddad']])}
        emptyTitle="None"
        emptyBody="None"
        canOpen={canOpen}
        canSeeDeliveries
      />,
    );

  it('lists the emergency first, marked urgent, in words', () => {
    show(true);
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows[0]!.dataset['urgent']).toBe('true');
    expect(within(rows[0]!).getByText('Emergency')).toBeTruthy();
    expect(within(rows[0]!).getByText('Noor Haddad')).toBeTruthy();
    expect(rows[1]!.dataset['urgent']).toBeUndefined();
    expect(screen.getByRole('link', { name: 'Open alert: Noor Haddad' })).toBeTruthy();
  });

  it('offers no detail link without the right to respond', () => {
    show(false);
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('polling', () => {
  it('reads the page every 10 seconds', () => {
    vi.useFakeTimers();
    wrap(<SafetyPoll />);
    act(() => {
      vi.advanceTimersByTime(SAFETY_POLL_MILLISECONDS * 2);
    });
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });
});
