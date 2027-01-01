// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { NoticeProvider } from '../ops/notice.tsx';
import { AddressCheckView } from './address-check.tsx';
import { GeofenceSummaryView } from './geofence-summary.tsx';
import { CheckAddressBadge, LowConfidenceProvider } from './low-confidence.tsx';
import { PlaceDetail } from './place-detail.tsx';
import { shortId } from '../shared/short-id.ts';
import type { PlaceDetailBody, StopCheck } from './types.ts';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-000000000001';
const NOTE = '0190a000-0000-7000-8000-000000000002';

const place: PlaceDetailBody = {
  id: ID,
  address: '12 Lane Street',
  postcode: '4101',
  building: null,
  pinSource: 'learned',
  sampleCount: 4,
  noteCount: 1,
  hasAccessCode: true,
  entrance: 'Side gate',
  parking: null,
  updatedAt: '2026-12-10T01:00:00.000Z',
  pin: { lat: -27.48, lng: 153.01 },
  corrections: [{ authorAccountId: NOTE, at: '2026-12-08T01:00:00.000Z' }],
  notes: [
    {
      id: NOTE,
      body: 'Dog in the yard',
      createdAt: '2026-12-09T01:00:00.000Z',
      hidden: false,
      authorAccountId: ID,
    },
  ],
};

const show = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <NoticeProvider>{node}</NoticeProvider>
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(cleanup);

describe('place page (package 94)', () => {
  it('names note authors and correctors, by short id when the name is unknown', () => {
    show(
      <PlaceDetail
        place={place}
        courierNames={{ [ID]: 'Ana Lee' }}
        canManage={false}
        csrfToken="c"
        zone="UTC"
      />,
    );
    expect(screen.getByText(/^Ana Lee, /u)).toBeTruthy();
    expect(screen.getByText('Courier corrections')).toBeTruthy();
    expect(screen.getByText(new RegExp(`^${shortId(NOTE)}, `, 'u'))).toBeTruthy();
  });

  it('offers no command without places.place.manage', () => {
    show(<PlaceDetail place={place} canManage={false} csrfToken="c" zone="UTC" />);
    expect(screen.getByText('Dog in the yard')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Hide|Remove|Forget/u })).toBeNull();
  });

  it('removes the access code only after the confirmation', async () => {
    call.mockResolvedValue({ ok: true, status: 204, body: null });
    show(<PlaceDetail place={place} canManage csrfToken="c" zone="UTC" />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove access code' }));
    expect(call).not.toHaveBeenCalled();
    const [, confirm] = screen.getAllByRole('button', { name: 'Remove access code' });
    fireEvent.click(confirm!);
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'DELETE',
      `places/admin/places/${ID}/access-code`,
      undefined,
      'c',
    );
  });

  it('hides a note with a POST', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    show(<PlaceDetail place={place} canManage csrfToken="c" zone="UTC" />);
    fireEvent.click(screen.getByRole('button', { name: /^Hide note from/u }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide note' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `places/admin/places/${ID}/notes/${NOTE}/hide`,
      {},
      'c',
    );
  });
});

const fine: StopCheck = {
  lowConfidence: false,
  reason: null,
  gapMetres: null,
  placeId: null,
  arrivals: [],
};

describe('address check and figures', () => {
  it('says why a stop needs checking, links its place and lists detections', () => {
    show(
      <AddressCheckView
        zone="UTC"
        checks={{
          pickup: fine,
          dropoff: {
            lowConfidence: true,
            reason: 'pin-gap',
            gapMetres: 312.4,
            placeId: ID,
            arrivals: [
              {
                mode: 'shadow',
                detectedAt: '2026-12-10T01:00:00.000Z',
                manualAt: null,
                undoneAt: null,
              },
            ],
          },
        }}
      />,
    );
    expect(screen.getByText(/Gap: 312 m\./u)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open drop-off place' }).getAttribute('href')).toBe(
      `/places/${ID}`,
    );
    expect(screen.getByText(/shadow, not applied/u)).toBeTruthy();
    expect(screen.getByText('No courier tap recorded')).toBeTruthy();
  });

  it('says when the reads failed', () => {
    show(
      <>
        <AddressCheckView checks={null} zone="UTC" />
        <GeofenceSummaryView summary={null} />
      </>,
    );
    expect(screen.getByText('The address check cannot be read now.')).toBeTruthy();
    expect(screen.getByText('The arrival figures cannot be read now.')).toBeTruthy();
  });

  it('badges only the low-confidence jobs', () => {
    show(
      <LowConfidenceProvider ids={[ID]}>
        <CheckAddressBadge deliveryId={ID} />
        <CheckAddressBadge deliveryId={NOTE} />
      </LowConfidenceProvider>,
    );
    expect(screen.getAllByText('Check address')).toHaveLength(1);
  });
});
