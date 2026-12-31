// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { callApi } from '../../api/client.ts';
import { NoticeProvider } from '../../ops/notice.tsx';
import { DelayStrip, type DelayStripProps } from './delay-strip.tsx';
import type { DelayItem, EtaWatch, RescueOptions } from './model.ts';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

const ID = '0190a000-0000-7000-8000-000000000001';
const SARA = '0190a000-0000-7000-8000-0000000000a1';
const OMID = '0190a000-0000-7000-8000-0000000000b2';

const item: DelayItem = {
  deliveryId: ID,
  state: 'late',
  phase: 'to-pickup',
  dueAt: '2027-01-01T01:00:00Z',
  predictedAt: '2027-01-01T01:12:00Z',
  lateMinutes: 12,
  courierId: SARA,
  temperature: 'chilled',
  coldPriority: true,
  since: '2027-01-01T00:40:00Z',
  notified: { recipient: true, merchant: false },
  rescuable: true,
  shadowRescue: { courierId: OMID, gainMinutes: 9, at: '2027-01-01T00:45:00Z' },
  lastRescue: null,
};
const watch: EtaWatch = {
  settings: { state: 'on', autoRescue: 'shadow', intervalSeconds: 60, aiExplanation: false },
  checkedAt: '2027-01-01T00:50:00Z',
  counts: { atRisk: 0, late: 1 },
  items: [item],
};
const options: RescueOptions = {
  deliveryId: ID,
  rescuable: true,
  reason: null,
  current: { courierId: SARA, etaSeconds: 1500 },
  candidates: [
    {
      courierId: OMID,
      vehicle: 'motorbike',
      coldBox: true,
      etaSeconds: 960,
      distanceMetres: 1400,
      gainMinutes: 9,
    },
  ],
  suggestedCourierId: OMID,
};

function show(props: Partial<DelayStripProps> = {}) {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <NoticeProvider>
        <DelayStrip
          watch={watch}
          courierNames={{ [SARA]: 'Sara', [OMID]: 'Omid' }}
          canAssign
          canOpenSettings
          aiExplain={false}
          csrfToken="token"
          {...props}
        />
      </NoticeProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(callApi).mockReset();
  router.refresh.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(cleanup);

describe('DelayStrip', () => {
  it('lists a late delivery with what is known about it', () => {
    show();
    expect(screen.getByText('Delays: 1 late, 0 at risk')).toBeTruthy();
    expect(screen.getByText('12 min late')).toBeTruthy();
    expect(screen.getByText('Chilled, priority')).toBeTruthy();
    expect(screen.getByText('Recipient told')).toBeTruthy();
    expect(screen.queryByText('Merchant told')).toBeNull();
    expect(screen.getByText('Shadow: would move to Omid, saving 9 min.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open delivery/ }).getAttribute('href')).toBe(
      `/deliveries/${ID}`,
    );
  });

  it('moves the delivery to the suggested courier in one click', async () => {
    vi.mocked(callApi)
      .mockResolvedValueOnce({ ok: true, body: options } as never)
      .mockResolvedValueOnce({ ok: true, body: { deliveryId: ID, courierId: OMID } } as never);
    show();
    fireEvent.click(screen.getByRole('button', { name: /Rescue delivery/ }));
    const move = await screen.findByRole('button', { name: 'Move to Omid' });
    expect(screen.getByTestId('rescue-current').textContent).toContain('Sara');
    expect(screen.getByRole<HTMLInputElement>('radio').checked).toBe(true);
    fireEvent.click(move);
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(callApi).toHaveBeenLastCalledWith(
      'POST',
      `dispatch/admin/deliveries/${ID}/rescue`,
      { courierId: OMID, vehicle: 'motorbike' },
      'token',
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says why a move was refused and reads the options again', async () => {
    vi.mocked(callApi)
      .mockResolvedValueOnce({ ok: true, body: options } as never)
      .mockResolvedValueOnce({
        ok: false,
        failure: { code: 'dispatch.rescue-not-possible' },
      } as never)
      .mockResolvedValueOnce({
        ok: true,
        body: { ...options, rescuable: false, reason: 'collected', candidates: [] },
      } as never);
    show();
    fireEvent.click(screen.getByRole('button', { name: /Rescue delivery/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Move to Omid' }));
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText(/it was collected or closed/)).toBeTruthy();
    expect(await within(dialog).findByText(/already collected the parcel/)).toBeTruthy();
  });

  it('offers no rescue after pickup or without the assign key', () => {
    show({ watch: { ...watch, items: [{ ...item, rescuable: false }] } });
    expect(screen.queryByRole('button', { name: /Rescue/ })).toBeNull();
    cleanup();
    show({ canAssign: false });
    expect(screen.queryByRole('button', { name: /Rescue/ })).toBeNull();
  });

  it('shows only a link to the settings while the watch is off', () => {
    show({ watch: { ...watch, settings: { ...watch.settings, state: 'off' }, items: [] } });
    expect(screen.getByRole('link').getAttribute('href')).toBe('/settings/eta-watch');
    expect(screen.queryByText(/Delays:/)).toBeNull();
  });

  it('says so when the watch cannot be read', () => {
    show({ watch: null });
    expect(screen.getByText(/could not be read/)).toBeTruthy();
  });
});
