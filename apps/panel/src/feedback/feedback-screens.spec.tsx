// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { NoticeProvider } from '../ops/notice.tsx';
import { SettingsForm } from '../settings/settings-form.tsx';
import type { SectionPage, SettingLeaf } from '../settings/types.ts';
import { DeliveryFeedbackView } from './delivery-card.tsx';
import { ProblemsList } from './problems-list.tsx';
import { RatingsList } from './ratings-list.tsx';
import { RequestsList } from './requests-list.tsx';
import { SummaryView } from './summary-view.tsx';
import { TipsTable } from './tips-table.tsx';
import type { Problem, Rating, RatingSummary, WindowRequest } from './types.ts';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-000000000001';
const COURIER = '0190a000-0000-7000-8000-000000000002';

const rating: Rating = {
  id: ID,
  deliveryId: ID,
  target: 'delivery',
  score: 2,
  tags: ['late', 'custom-tag'],
  comment: 'Came an hour late',
  courierId: COURIER,
  merchantId: ID,
  sellerKey: 'grill house',
  sellerName: 'Grill House',
  createdAt: '2026-12-10T01:00:00.000Z',
  reviewStatus: 'open',
  reviewNote: null,
  reviewedBy: null,
  reviewedAt: null,
};
const problem: Problem = {
  id: ID,
  deliveryId: ID,
  merchantId: ID,
  courierId: null,
  type: 'missing-item',
  comment: null,
  status: 'open',
  createdAt: '2026-12-10T01:00:00.000Z',
  closedBy: null,
  closedAt: null,
  closeNote: null,
};
const request: WindowRequest = {
  id: ID,
  deliveryId: ID,
  merchantId: ID,
  kind: 'redelivery',
  windowStart: '2026-12-11T01:00:00.000Z',
  windowEnd: '2026-12-11T03:00:00.000Z',
  status: 'sent',
  createdAt: '2026-12-10T01:00:00.000Z',
  closedBy: null,
  closedAt: null,
};

const show = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <NoticeProvider>{node}</NoticeProvider>
    </NextIntlClientProvider>,
  );
const props = { courierNames: { [COURIER]: 'Ana Lee' }, zone: 'UTC', csrfToken: 'c' };

beforeEach(() => {
  vi.clearAllMocks();
  call.mockResolvedValue({ ok: true, status: 200, body: {} });
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(cleanup);

const confirm = (label: string) => {
  const buttons = screen.getAllByRole('button', { name: label });
  fireEvent.click(buttons[buttons.length - 1]!);
};

describe('feedback lists (package 95)', () => {
  it('shows a low rating with its score, tags, comment and courier', () => {
    show(<RatingsList {...props} ratings={[rating]} empty="review" canManage={false} />);
    expect(screen.getByText('2 of 5')).toBeTruthy();
    expect(screen.getByText('Late')).toBeTruthy();
    // A tag the panel has no words for shows as its code.
    expect(screen.getByText('custom tag')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ana Lee' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Close/u })).toBeNull();
  });

  it('closes a review with the note', async () => {
    show(<RatingsList {...props} ratings={[rating]} empty="review" canManage />);
    fireEvent.click(screen.getByRole('button', { name: /^Close review of the rating/u }));
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Note (optional)'), {
      target: { value: ' Spoke to Ana ' },
    });
    confirm('Close review');
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `feedback/admin/ratings/${ID}/close-review`,
      { note: 'Spoke to Ana' },
      'c',
    );
  });

  it('closes a problem without a note as null', async () => {
    show(<ProblemsList {...props} problems={[problem]} canManage />);
    fireEvent.click(screen.getByRole('button', { name: /^Close report: Missing item/u }));
    confirm('Close report');
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `feedback/admin/problems/${ID}/close`,
      { note: null },
      'c',
    );
  });

  it('records a request as declined, and offers nothing without manage', async () => {
    show(<RequestsList {...props} requests={[request]} canManage />);
    fireEvent.click(screen.getByRole('button', { name: /^Decline: window from/u }));
    confirm('Decline');
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `feedback/admin/requests/${ID}/close`,
      { outcome: 'declined' },
      'c',
    );
    cleanup();
    show(<RequestsList {...props} requests={[request]} canManage={false} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says what each empty list is for', () => {
    show(
      <>
        <RatingsList {...props} ratings={[]} empty="review" canManage />
        <TipsTable tips={[]} courierNames={{}} zone="UTC" />
      </>,
    );
    expect(screen.getByText('Nothing to review')).toBeTruthy();
    expect(screen.getByText('No tips yet')).toBeTruthy();
  });

  it('shows averages, and couriers in the order the API sends them', () => {
    const score = { count: 2, average: 3, distribution: [0, 1, 0, 1, 0] };
    const summary: RatingSummary = {
      days: 30,
      capped: false,
      targets: {
        delivery: score,
        pickup: { count: 0, average: null, distribution: [0, 0, 0, 0, 0] },
        dropoff: score,
      },
      couriers: [
        { courierId: COURIER, ...score },
        { courierId: ID, ...score, average: 4.5 },
      ],
      sellers: [],
      tags: { delivery: { late: 2 }, pickup: {}, dropoff: {} },
    };
    show(<SummaryView summary={summary} courierNames={props.courierNames} />);
    const table = screen.getByRole('table', { name: 'Couriers, fewest stars first' });
    const names = within(table)
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent);
    expect(names[0]).toBe('Ana Lee');
    expect(screen.getByText('Most chosen: Late (2)')).toBeTruthy();
    expect(screen.getByText('No seller has a pickup rating in this period.')).toBeTruthy();
    expect(screen.getByText(/never restricts a courier/u)).toBeTruthy();
  });

  it('shows one delivery’s wishes and tip, and says when it cannot be read', () => {
    show(
      <>
        <DeliveryFeedbackView
          courierNames={{}}
          zone="UTC"
          feedback={{
            preference: {
              dropPreference: 'leave_at_door',
              instructions: 'Ring twice',
              safePlace: null,
            },
            ratings: [],
            problems: [],
            requests: [],
            tips: [
              {
                id: ID,
                deliveryId: ID,
                courierId: COURIER,
                amount: 500,
                currency: 'AUD',
                status: 'paid',
                createdAt: '2026-12-10T01:00:00.000Z',
                paidAt: null,
              },
            ],
          }}
        />
        <DeliveryFeedbackView feedback={null} courierNames={{}} zone="UTC" />
      </>,
    );
    expect(screen.getByText('Leave at the door')).toBeTruthy();
    expect(screen.getByText('Ring twice')).toBeTruthy();
    expect(screen.getByText('$5.00, paid')).toBeTruthy();
    expect(screen.getByText('Feedback cannot be read now.')).toBeTruthy();
  });
});

const leaf = (path: string, kind: SettingLeaf['kind'], value: unknown): SettingLeaf => ({
  path: `trackingPage.${path}`,
  kind,
  value,
  defaultValue: value,
});

const settings: SectionPage = {
  section: 'tracking-page',
  category: 'operations',
  needsApproval: true,
  context: {
    currency: 'NZD',
    timeZone: 'Pacific/Auckland',
    taxRateBps: 1500,
    pricesIncludeTax: true,
    areas: [],
  },
  inForce: null,
  scheduled: [],
  pending: null,
  history: [],
  leaves: [
    leaf('actions.reschedule', 'boolean', false),
    leaf('tips.windowHours', 'integer', 48),
    leaf('reschedule.dayStart', 'text', '08:00'),
    leaf('reschedule.dayEnd', 'text', '20:00'),
    leaf('ratings.tags.delivery', 'list', [{ code: 'on-time', label: 'On time' }]),
    leaf('problems.types', 'list', ['late']),
    leaf('tips.presetsMinor', 'list', [300, 500]),
    leaf('languages', 'list', ['en']),
  ],
};

describe('Settings > Tracking page (package 95)', () => {
  const form = () =>
    show(<SettingsForm page={settings} canEdit csrfToken="c" tomorrowLocal="2026-12-11T00:00" />);
  const save = () => fireEvent.click(screen.getByRole('button', { name: /Send for approval/u }));

  it('sends only what differs from the defaults: switches, tags, amounts and languages', async () => {
    form();
    fireEvent.click(screen.getByLabelText('Reschedule'));
    fireEvent.change(screen.getByLabelText('Amount 2 (NZD)'), { target: { value: '7.50' } });
    fireEvent.click(screen.getByLabelText('Persian'));
    fireEvent.change(screen.getByLabelText('Recipient, on the delivery: label 1'), {
      target: { value: 'Right on time' },
    });
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]?.[1]).toBe('settings/admin/operations/changes');
    expect(call.mock.calls[0]?.[2]).toMatchObject({
      section: 'tracking-page',
      values: {
        'trackingPage.actions.reschedule': true,
        'trackingPage.tips.presetsMinor': [300, 750],
        'trackingPage.languages': ['en', 'fa'],
        'trackingPage.ratings.tags.delivery': [{ code: 'on-time', label: 'Right on time' }],
      },
    });
  });

  it('stops a save with hours in the wrong order or no language', () => {
    form();
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '07:00' } });
    fireEvent.click(screen.getByLabelText('English'));
    save();
    expect(screen.getByText('Enter a time after the earliest hour.')).toBeTruthy();
    expect(screen.getByText('Choose at least one language.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });
});
