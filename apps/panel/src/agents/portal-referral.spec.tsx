// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { AddReferralButton, StartThreadButton } from './agent-forms.tsx';
import { NoticeProvider } from '../ops/notice.tsx';
import { PayoutAccountCard, ReferralCodeCard, stripeOnboardingUrl } from './portal-referral.tsx';

const call = vi.mocked(callApi);
const assign = vi.fn();
const COURIER = '0190a000-0000-7000-8000-00000000f001';

function show(node: ReactElement) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <NoticeProvider>{node}</NoticeProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, 'location', {
    value: { ...window.location, assign },
    configurable: true,
  });
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('stripeOnboardingUrl', () => {
  it('accepts only https on connect.stripe.com', () => {
    expect(stripeOnboardingUrl('https://connect.stripe.com/setup/e/abc')).toBe(
      'https://connect.stripe.com/setup/e/abc',
    );
    for (const bad of [
      'http://connect.stripe.com/x',
      'https://connect.stripe.com.evil.example/x',
      'https://connect.stripe.com@evil.example/x',
      'https://evil.example/https://connect.stripe.com/',
      'javascript:alert(1)',
      '',
      null,
      42,
    ]) {
      expect(stripeOnboardingUrl(bad)).toBeNull();
    }
  });
});

describe('referral code card', () => {
  it('shows the code and copies it', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    show(<ReferralCodeCard code="ABCD2345" />);
    expect(screen.getByText('ABCD2345')).toBeTruthy();
    expect(
      screen.getByText(/Drivers type this code in the Mondapac Drive courier app/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('ABCD2345'));
    await screen.findByText('Code copied.');
  });
});

describe('payout account card', () => {
  it.each(['none', 'pending'] as const)('sends a %s agent to Stripe', async (status) => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { url: 'https://connect.stripe.com/setup/e/abc', expiresAt: '2026-12-13T01:00:00Z' },
    });
    show(<PayoutAccountCard status={status} csrfToken="csrf-1" />);
    fireEvent.click(
      screen.getByRole('button', { name: status === 'none' ? 'Set up payouts' : 'Continue setup' }),
    );
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('POST', 'agents/me/payout-account/link', {}, 'csrf-1'),
    );
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://connect.stripe.com/setup/e/abc'),
    );
  });

  it('refuses a link that is not on connect.stripe.com', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { url: 'https://evil.example/', expiresAt: '2026-12-13T01:00:00Z' },
    });
    show(<PayoutAccountCard status="none" csrfToken="c" />);
    fireEvent.click(screen.getByRole('button', { name: 'Set up payouts' }));
    await screen.findByText('The setup link was not valid. Try again.');
    expect(assign).not.toHaveBeenCalled();
  });

  it('says why payouts cannot start', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 503, code: 'agents.payouts-disabled' },
    });
    show(<PayoutAccountCard status="none" csrfToken="c" />);
    fireEvent.click(screen.getByRole('button', { name: 'Set up payouts' }));
    await screen.findByText('Payouts are not switched on yet. Try again later.');
  });

  it('says payouts are ready, with no button', () => {
    show(<PayoutAccountCard status="ready" csrfToken="c" />);
    expect(screen.getByText('Payouts ready')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('driver forms', () => {
  it('links a driver by courier id', async () => {
    call.mockResolvedValue({ ok: true, status: 201, body: {} });
    show(<AddReferralButton agentId="a1" csrfToken="csrf-2" />);
    fireEvent.click(screen.getByRole('button', { name: 'Link driver…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Link driver' }));
    expect(screen.getByText('Enter the courier id (a UUID).')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Courier id'), { target: { value: COURIER } });
    fireEvent.click(screen.getByRole('button', { name: 'Link driver' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'agents/admin/agents/a1/referrals',
        { courierId: COURIER },
        'csrf-2',
      ),
    );
  });

  it('starts a thread about one of the agent drivers', async () => {
    call.mockResolvedValue({ ok: true, status: 201, body: {} });
    show(<StartThreadButton path="agents/me/threads" drivers={[COURIER]} csrfToken="csrf-3" />);
    fireEvent.click(screen.getByRole('button', { name: 'New message…' }));
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Delay' } });
    fireEvent.change(screen.getByLabelText('About a driver (optional)'), {
      target: { value: COURIER },
    });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'agents/me/threads',
        { subject: 'Delay', body: 'Hello', courierId: COURIER },
        'csrf-3',
      ),
    );
  });
});
