// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { InviteBulkButton } from './invite-bulk-button.tsx';
import { RosterTable, type RosterRow } from './roster-table.tsx';

const call = vi.mocked(callApi);
const ID_A = '0190a000-0000-7000-8000-0000000000a1';
const ID_B = '0190a000-0000-7000-8000-0000000000b2';

const rows: readonly RosterRow[] = [
  {
    id: ID_A,
    name: 'Noor Haddad',
    tag: 'idle',
    employment: 'employee',
    coldChain: true,
    vehicles: 2,
    area: 'inner',
    pingAge: 40,
    idleFor: 720,
    toReview: 0,
  },
  {
    id: ID_B,
    name: 'Sam Lee',
    tag: 'busy',
    employment: 'contractor',
    coldChain: false,
    vehicles: 1,
    area: 'north',
    pingAge: null,
    idleFor: null,
    toReview: 2,
  },
];

function show(
  over: {
    rows?: readonly RosterRow[];
    message?: boolean;
    forceOffline?: boolean;
    ping?: boolean;
  } = {},
) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <RosterTable
        rows={over.rows ?? rows}
        csrfToken="csrf-1"
        can={{ message: over.message ?? true, forceOffline: over.forceOffline ?? true }}
        showPing={over.ping ?? true}
        emptyBody="Nobody is online in this view right now."
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('roster table', () => {
  it('shows each courier with tag, terms, area and ages, linking to the profile', () => {
    show();
    const first = screen.getByRole('row', { name: /Noor Haddad/ });
    expect(within(first).getByRole('link', { name: 'Noor Haddad' }).getAttribute('href')).toBe(
      `/couriers/${ID_A}`,
    );
    expect(within(first).getByText('Idle')).toBeTruthy();
    expect(within(first).getByText('Employed')).toBeTruthy();
    expect(within(first).getByText('40 s ago')).toBeTruthy();
    expect(within(first).getByText('12 min ago')).toBeTruthy();
    const second = screen.getByRole('row', { name: /Sam Lee/ });
    expect(within(second).getByText('Gig')).toBeTruthy();
    expect(within(second).getByText('No ping')).toBeTruthy();
    expect(within(second).getByText('2 documents to review')).toBeTruthy();
  });

  it('hides the last ping column without the tracking key', () => {
    show({ ping: false });
    expect(screen.queryByRole('columnheader', { name: 'Last ping' })).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Idle for' })).toBeTruthy();
  });

  it('shows the empty state with its sentence', () => {
    show({ rows: [] });
    expect(screen.getByText('No couriers here')).toBeTruthy();
    expect(screen.getByText('Nobody is online in this view right now.')).toBeTruthy();
  });

  it('has no tick boxes or bulk buttons without a bulk key', () => {
    show({ message: false, forceOffline: false });
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Message ticked/ })).toBeNull();
  });

  it('shows only the bulk action the session may take, disabled until a courier is ticked', () => {
    show({ forceOffline: false });
    expect(screen.queryByRole('button', { name: 'Force offline…' })).toBeNull();
    const button = screen.getByRole('button', { name: 'Message ticked couriers…' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Tick Noor Haddad' }));
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText('1 courier ticked')).toBeTruthy();
  });

  it('ticks every courier from the header box', () => {
    show();
    fireEvent.click(screen.getByRole('checkbox', { name: /Tick every courier/ }));
    expect(screen.getByText('2 couriers ticked')).toBeTruthy();
  });

  it('messages each ticked courier in turn and lists what happened', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 201, body: {} }).mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'fleet.courier.not-active' },
    });
    show();
    fireEvent.click(screen.getByRole('checkbox', { name: /Tick every courier/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Message ticked couriers…' }));
    const dialog = screen.getByRole('dialog');
    // An empty message is refused before anything is sent.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send message' }));
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('Message'), { target: { value: ' Hello ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(within(dialog).getByText('1 of 2 done.')).toBeTruthy());
    expect(call).toHaveBeenNthCalledWith(
      1,
      'POST',
      `fleet/admin/couriers/${ID_A}/messages`,
      { text: 'Hello' },
      'csrf-1',
    );
    expect(call).toHaveBeenNthCalledWith(
      2,
      'POST',
      `fleet/admin/couriers/${ID_B}/messages`,
      { text: 'Hello' },
      'csrf-1',
    );
    expect(
      within(dialog).getByText(/Only active couriers can be messaged or taken offline\./),
    ).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it('forces ticked couriers offline only with a reason', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    show();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Tick Sam Lee' }));
    fireEvent.click(screen.getByRole('button', { name: 'Force offline…' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Force offline' }));
    expect(screen.getByText('Choose a reason.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'conduct' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Force offline' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `fleet/admin/couriers/${ID_B}/force-offline`,
      { reason: 'conduct' },
      'csrf-1',
    );
  });
});

describe('bulk invitations', () => {
  function open(text: string) {
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <InviteBulkButton csrfToken="csrf-1" />
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Invite couriers' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Email addresses'), { target: { value: text } });
    return dialog;
  }

  it('refuses an empty list, a bad address and more than 20 before sending', () => {
    let dialog = open('');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitations' }));
    expect(screen.getByText('Enter at least one email address.')).toBeTruthy();
    cleanup();
    dialog = open('ada@example.test\nnot-an-address');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitations' }));
    expect(screen.getByText('not-an-address is not an email address.')).toBeTruthy();
    cleanup();
    const many = Array.from({ length: 21 }, (_, i) => `c${i}@example.test`).join('\n');
    dialog = open(many);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitations' }));
    expect(screen.getByText('Enter at most 20 addresses at a time.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('sends one by one and stops at the first 429, saying what was sent and what was not', async () => {
    call
      .mockResolvedValueOnce({ ok: true, status: 201, body: {} })
      .mockResolvedValueOnce({ ok: false, failure: { status: 429, code: 'request.throttled' } });
    const dialog = open('a@example.test\nb@example.test\nc@example.test');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitations' }));
    await waitFor(() => expect(within(dialog).getByText('1 of 3 done.')).toBeTruthy());
    expect(call).toHaveBeenCalledTimes(2);
    expect(call).toHaveBeenNthCalledWith(
      1,
      'POST',
      'identity/admin/couriers/invitations',
      { email: 'a@example.test' },
      'csrf-1',
    );
    const items = within(dialog)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(items[0]).toBe('a@example.test: Invitation sent');
    expect(items[1]).toContain('the invitation limit is used up');
    expect(items[2]).toContain('Not sent');
  });
});
