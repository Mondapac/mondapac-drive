// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { NoticeProvider } from '../ops/notice.tsx';
import { SellerProfileForm } from './profile-form.tsx';
import type { SellerProfile } from './types.ts';

const call = vi.mocked(callApi);
const profile: SellerProfile = {
  hours: '7 am to 6 pm',
  handoverNotes: 'Ring the side door.',
  updatedAt: '2026-12-10T01:00:00.000Z',
  updatedBy: 'someone',
  version: 3,
};

function show(over: { profile?: SellerProfile | null; canManage?: boolean } = {}) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <NoticeProvider>
        <SellerProfileForm
          sellerKey="crescent halal meats"
          profile={over.profile === undefined ? profile : over.profile}
          canManage={over.canManage ?? true}
          csrfToken="csrf-1"
        />
      </NoticeProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('seller profile form', () => {
  it('saves hours and notes with the version that was read', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    show();
    fireEvent.change(screen.getByLabelText('Pickup hours'), {
      target: { value: ' 6 am to 3 pm ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save pickup details' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'delivery/admin/sellers/crescent%20halal%20meats/profile',
      { hours: '6 am to 3 pm', handoverNotes: 'Ring the side door.', expectedVersion: 3 },
      'csrf-1',
    );
    await waitFor(() => expect(screen.getByText('Pickup details saved.')).toBeTruthy());
    expect(router.refresh).toHaveBeenCalled();
  });

  it('creates a first profile at version 0 and sends empty fields as null', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    show({ profile: null });
    fireEvent.click(screen.getByRole('button', { name: 'Save pickup details' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]?.[2]).toEqual({
      hours: null,
      handoverNotes: null,
      expectedVersion: 0,
    });
  });

  it('explains a version conflict instead of overwriting', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'seller.version-conflict' },
    });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Save pickup details' }));
    await waitFor(() =>
      expect(screen.getByText(/Someone else saved these details first/)).toBeTruthy(),
    );
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('refuses control characters before sending', () => {
    show();
    fireEvent.change(screen.getByLabelText('Handover notes for couriers'), {
      target: { value: 'bell\u0007' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save pickup details' }));
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('plain text');
  });

  it('shows the profile read-only without the manage key', () => {
    show({ canManage: false });
    expect(screen.queryByRole('button', { name: 'Save pickup details' })).toBeNull();
    expect(screen.getByText('7 am to 6 pm')).toBeTruthy();
    expect(screen.getByText('Ring the side door.')).toBeTruthy();
  });
});
