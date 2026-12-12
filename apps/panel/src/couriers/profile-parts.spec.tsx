// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import type { FleetCourier } from '../fleet/types.ts';

vi.mock('next-intl/server', () => ({
  getTranslations: (namespace?: string) =>
    Promise.resolve(
      createTranslator(
        namespace === undefined
          ? { locale: 'en-AU', messages }
          : { locale: 'en-AU', messages, namespace: namespace as 'roster' },
      ),
    ),
  getLocale: () => Promise.resolve('en-AU'),
  getTimeZone: () => Promise.resolve('Australia/Brisbane'),
}));

import { CourierWeek, MessagesList, NowAndDetails, PerformanceView } from './profile-parts.tsx';
import type { CourierPerformance, ShiftPlanWeek } from './types.ts';

const ID = '0190a000-0000-7000-8000-000000000009';
afterEach(cleanup);

const performance = (over: Partial<CourierPerformance> = {}): CourierPerformance => ({
  days: 7,
  from: '2026-12-05T00:00:00.000Z',
  to: '2026-12-12T00:00:00.000Z',
  offers: { sent: 12, accepted: 9, declined: 2, expired: 1 },
  acceptanceRate: 0.75,
  deliveries: { delivered: 21, failed: 1, withPromise: 4, onTime: 3 },
  onTimeRate: 0.75,
  avgPickupSeconds: 380,
  avgDropSeconds: 240,
  ...over,
});

describe('performance view', () => {
  it('shows the six figures with what each covers, and a link to the other window', async () => {
    render(await PerformanceView({ performance: performance(), courierId: ID }));
    const list = screen.getByRole('list', { name: 'Performance, last 7 days' });
    const text = list.textContent ?? '';
    expect(text).toContain('Acceptance rate75%');
    expect(text).toContain('9 of 12 offers');
    expect(text).toContain('On-time rate75%');
    expect(text).toContain('3 of 4 scheduled deliveries');
    expect(text).toContain('Average pickup time6 min');
    expect(text).toContain('Delivered21');
    expect(text).toContain('Failed at the door1');
    expect(screen.getByRole('link', { name: 'Show 30 days' }).getAttribute('href')).toBe(
      `/couriers/${ID}?days=30`,
    );
  });

  it('shows a dash and says why when there is nothing to divide by', async () => {
    render(
      await PerformanceView({
        performance: performance({
          days: 30,
          offers: { sent: 0, accepted: 0, declined: 0, expired: 0 },
          acceptanceRate: null,
          deliveries: { delivered: 0, failed: 0, withPromise: 0, onTime: 0 },
          onTimeRate: null,
          avgPickupSeconds: null,
          avgDropSeconds: null,
        }),
        courierId: ID,
      }),
    );
    const text = screen.getByRole('list', { name: 'Performance, last 30 days' }).textContent ?? '';
    expect(text).toContain('Acceptance rate-');
    expect(text).toContain('No offers in this window');
    expect(text).toContain('No scheduled deliveries');
    expect(screen.getByRole('link', { name: 'Show 7 days' })).toBeTruthy();
  });
});

describe('messages list', () => {
  it('shows an empty state and then the messages newest first', async () => {
    render(await MessagesList({ list: { items: [] } }));
    expect(screen.getByText('No messages yet')).toBeTruthy();
    cleanup();
    render(
      await MessagesList({
        list: {
          items: [
            { id: 'm2', text: 'Second', sentAt: '2026-12-12T01:00:00.000Z' },
            { id: 'm1', text: 'First', sentAt: '2026-12-11T01:00:00.000Z' },
          ],
        },
      }),
    );
    expect(
      screen
        .getAllByRole('listitem')
        .map((li) => (li.textContent?.startsWith('Second') ? 'Second' : 'First')),
    ).toEqual(['Second', 'First']);
  });
});

const courier = (over: Partial<FleetCourier> = {}): FleetCourier => ({
  id: ID,
  accountId: 'acc-1',
  activeDeliveryId: null,
  status: 'active',
  employmentType: 'employee',
  coldChainCapable: false,
  taxRegistered: true,
  serviceAreaCode: 'inner',
  shift: 'online',
  idleSince: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  vehicles: [],
  documents: [],
  ...over,
});

describe('now and details', () => {
  it('links the delivery on board only for a session that may see deliveries', async () => {
    const busy = courier({ activeDeliveryId: 'd1', shift: 'on_delivery' });
    render(await NowAndDetails({ courier: busy, canViewDeliveries: true }));
    expect(
      screen.getByRole('link', { name: 'Open the delivery on board' }).getAttribute('href'),
    ).toBe('/deliveries/d1');
    cleanup();
    render(await NowAndDetails({ courier: busy, canViewDeliveries: false }));
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Carrying a delivery.')).toBeTruthy();
  });

  it('says offline or free when nothing is on board', async () => {
    render(
      await NowAndDetails({ courier: courier({ shift: 'offline' }), canViewDeliveries: true }),
    );
    expect(screen.getByText('Offline.')).toBeTruthy();
    cleanup();
    render(await NowAndDetails({ courier: courier(), canViewDeliveries: true }));
    expect(screen.getByText('No delivery on board.')).toBeTruthy();
  });
});

describe('courier week', () => {
  const plan: ShiftPlanWeek = {
    week: '2026-12-14',
    timeZone: 'Australia/Brisbane',
    days: [
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
    ],
    publishedAt: null,
    changedSincePublish: true,
    past: false,
    shifts: [
      {
        id: 's1',
        courierId: ID,
        accountId: 'acc-1',
        date: '2026-12-15',
        start: '08:00',
        minutes: 480,
        serviceAreaCode: 'inner',
        vehicleId: null,
      },
      {
        id: 's2',
        courierId: 'someone-else',
        accountId: 'acc-9',
        date: '2026-12-16',
        start: '09:00',
        minutes: 240,
        serviceAreaCode: 'north',
        vehicleId: null,
      },
    ],
    couriers: [],
    coverage: [],
  };

  it("shows only this courier's shifts and Off for the other days", async () => {
    render(await CourierWeek({ plan, courierId: ID, accountId: 'acc-1' }));
    const days = screen.getAllByRole('listitem');
    expect(days).toHaveLength(7);
    expect(within(days[1] as HTMLElement).getByText(/8:00 am to 4:00 pm/i)).toBeTruthy();
    expect(within(days[2] as HTMLElement).getByText('Off')).toBeTruthy();
    expect(screen.getByText(/has not been published/)).toBeTruthy();
    expect(screen.getByText('Changes not yet published')).toBeTruthy();
  });
});
