// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { NoticeProvider } from '../../ops/notice.tsx';
import { CustodyView } from './custody-view.tsx';
import type { CustodyBody, CustodyEntry } from './types.ts';

const call = vi.mocked(callApi);
const DELIVERY = '0190a000-0000-7000-8000-000000000001';
const ANA = '0190a000-0000-7000-8000-0000000000c1';

const entry = (over: Partial<CustodyEntry>): CustodyEntry => ({
  id: 'e1',
  at: '2026-10-25T01:00:00Z',
  step: 'scanned',
  stage: 'pickup',
  code: 'MDA1B2C3D4E501',
  parcelSeq: 1,
  method: 'camera',
  reason: null,
  actor: { kind: 'courier', id: ANA },
  point: { lat: -27.46977, lng: 153.02513 },
  attempt: 1,
  ...over,
});

const body = (over: Partial<CustodyBody>): CustodyBody => ({
  policy: { pickup: 'required', dropoff: 'optional', allowManualEntry: true },
  labelFormat: 'qr',
  parcels: [{ seq: 1, code: 'MDA1B2C3D4E501', source: 'drive' }],
  guards: {
    pickup: { state: 'blocked', code: 'parcel.scan-required', missing: ['MDA1B2C3D4E501'] },
    dropoff: { state: 'ok' },
  },
  entries: [],
  ...over,
});

function show(custody: CustodyBody, canOverride = true, zone = 'Australia/Brisbane') {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <NoticeProvider>
        <CustodyView
          deliveryId={DELIVERY}
          custody={custody}
          names={{ courier: new Map([[ANA, 'Ana']]), admin: new Map(), merchant: new Map() }}
          zone={zone}
          canOverride={canOverride}
          csrfToken="csrf"
        />
      </NoticeProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  call.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('custody guard', () => {
  it('shows the blocked stage with its missing codes and the labels link', () => {
    show(body({}));
    expect(screen.getByText('Blocked')).toBeTruthy();
    expect(screen.getByText('Missing:').textContent).toContain('MDA1B2C3D4E501');
    expect(screen.getByRole('link', { name: 'Download labels (PDF)' }).getAttribute('href')).toBe(
      `/api/delivery/admin/deliveries/${DELIVERY}/labels.pdf`,
    );
    expect(screen.queryByRole('button', { name: 'Override drop-off scan' })).toBeNull();
  });

  it('offers no override without the manage key', () => {
    show(body({}), false);
    expect(screen.queryByRole('button', { name: /Override/ })).toBeNull();
    expect(screen.getByText('A dispatcher can override this.')).toBeTruthy();
  });

  it('asks for a reason before it sends, then posts it with the CSRF token', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    show(body({}));
    fireEvent.click(screen.getByRole('button', { name: 'Override pickup scan' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Override' }));
    expect(within(dialog).getByText('Enter a reason.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: ' Label torn ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Override' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `delivery/admin/deliveries/${DELIVERY}/custody/override`,
      { stage: 'pickup', reason: 'Label torn' },
      'csrf',
    );
  });

  it('words the refusal by its code', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 422, code: 'parcel.override-not-needed' },
    });
    show(body({}));
    fireEvent.click(screen.getByRole('button', { name: 'Override pickup scan' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'x' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Override' }));
    expect(await within(dialog).findByText('This stage is no longer blocked.')).toBeTruthy();
  });
});

describe('custody log', () => {
  it('says who, when in the Market zone, where and how', () => {
    show(
      body({
        entries: [
          entry({}),
          entry({
            id: 'e2',
            method: 'manual',
            reason: 'Smudged',
            point: null,
            actor: { kind: 'courier', id: '0190a000-0000-7000-8000-0000000000ff' },
          }),
          entry({
            id: 'e3',
            step: 'handed_to_courier',
            stage: null,
            code: null,
            parcelSeq: null,
            method: null,
            actor: { kind: 'system', id: 'system' },
          }),
        ],
      }),
    );
    const rows = within(screen.getByRole('list', { name: 'Custody log' })).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('Courier Ana, -27.46977, 153.02513');
    expect(rows[0]!.textContent).toContain('11:00');
    expect(rows[0]!.textContent).toContain('Camera scan');
    expect(rows[1]!.textContent).toContain('Typed by hand: Smudged');
    expect(rows[1]!.textContent).toContain('no location');
    expect(rows[2]!.textContent).toContain('All parcels');
    expect(rows[2]!.textContent).toContain('System');
  });

  it('follows the zone of another Market', () => {
    show(body({ entries: [entry({})] }), true, 'Pacific/Auckland');
    expect(screen.getByRole('list', { name: 'Custody log' }).textContent).toContain('2:00');
  });
});
