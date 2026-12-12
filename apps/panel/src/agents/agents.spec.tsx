// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: (namespace?: string) =>
    Promise.resolve(createTranslator({ locale: 'en-AU', messages, namespace: namespace as never })),
  getLocale: () => Promise.resolve('en-AU'),
  getTimeZone: () => Promise.resolve('Australia/Brisbane'),
}));

import { callApi } from '../api/client.ts';
import { formatMoney } from '../ops/money.ts';
import { NoticeProvider } from '../ops/notice.tsx';
import { shortId } from '../shared/short-id.ts';
import {
  checkCode,
  checkPeriod,
  checkRate,
  checkReferral,
  checkThread,
  IssueCodeButton,
} from './agent-forms.tsx';
import { ReferralsTable, StatementsTable } from './agent-sections.tsx';
import { AgentsTable } from './agents-table.tsx';
import { MessageList } from './conversation.tsx';
import { FlagsList } from './flags-list.tsx';
import { LiveRefresh, POLL_MILLISECONDS } from './live-refresh.tsx';
import { codeOf, joinErrors, JoinForm } from './portal-forms.tsx';
import type { AgentSummary, IssueFlag, Referral, StatementSummary } from './types.ts';

const call = vi.mocked(callApi);
const AGENT = '0190a000-0000-7000-8000-00000000a001';
const ACCOUNT = '0190a000-0000-7000-8000-00000000b001';
const STATEMENT = '0190a000-0000-7000-8000-00000000c001';
const REFERRAL = '0190a000-0000-7000-8000-00000000d001';
const FLAG = '0190a000-0000-7000-8000-00000000e001';

// Both Markets: AU (AUD, 2 decimals) and the synthetic ZZ (a 0-decimal currency).
const MARKETS = [
  { name: 'AU', currency: 'AUD', amount: '123456' },
  { name: 'ZZ', currency: 'JPY', amount: '123456' },
] as const;

const agent = (over: Partial<AgentSummary> = {}): AgentSummary => ({
  agentId: AGENT,
  accountId: ACCOUNT,
  displayName: 'Samira Haddad',
  email: 'samira@example.com',
  status: 'active',
  rateBps: 250,
  referredShops: 3,
  accruedThisMonth: { amount: '123456', currency: 'AUD' },
  joinedAt: '2026-11-01T00:00:00Z',
  ...over,
});

const statement = (over: Partial<StatementSummary> = {}): StatementSummary => ({
  statementId: STATEMENT,
  agentId: AGENT,
  period: '2026-11',
  total: { amount: '4250', currency: 'AUD' },
  lineCount: 12,
  status: 'accrued',
  createdAt: '2026-12-01T00:00:00Z',
  approvedAt: null,
  approvedBy: null,
  paidAt: null,
  paymentReference: null,
  ...over,
});

function show(node: ReactElement) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <NoticeProvider>{node}</NoticeProvider>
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
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('agent hub form checks', () => {
  const rateMessages = { rate: 'bad rate', day: 'bad day' };

  it('sends a rate as whole basis points, from now unless a day is given', () => {
    expect(checkRate({ rate: '2.5', effectiveFrom: '' }, rateMessages)).toEqual({
      ok: true,
      body: { rateBps: 250 },
    });
    expect(checkRate({ rate: '10', effectiveFrom: '2027-01-01' }, rateMessages)).toEqual({
      ok: true,
      body: { rateBps: 1000, effectiveFrom: '2027-01-01' },
    });
    expect(checkRate({ rate: '101', effectiveFrom: '2027-02-30' }, rateMessages)).toEqual({
      ok: false,
      errors: { rate: 'bad rate', effectiveFrom: 'bad day' },
    });
  });

  it('takes a seller id and an optional first day for a referral', () => {
    const m = { shop: 'bad shop', day: 'bad day' };
    expect(checkReferral({ shopId: ' seller_42 ', startsAt: '' }, m)).toEqual({
      ok: true,
      body: { shopId: 'seller_42' },
    });
    expect(checkReferral({ shopId: '../x', startsAt: 'soon' }, m)).toEqual({
      ok: false,
      errors: { shopId: 'bad shop', startsAt: 'bad day' },
    });
  });

  it('binds a code to an email or an E.164 phone, with an optional starting rate', () => {
    const m = { contact: 'bad contact', rate: 'bad rate' };
    expect(
      checkCode({ contact: 'New.Agent@Example.com', expiresInHours: '24', rate: '' }, m),
    ).toEqual({
      ok: true,
      body: { email: 'new.agent@example.com', expiresInHours: 24 },
    });
    expect(
      checkCode({ contact: '+61 (400) 000-000', expiresInHours: '168', rate: '3' }, m),
    ).toEqual({
      ok: true,
      body: { phone: '+61400000000', expiresInHours: 168, rateBps: 300 },
    });
    // An hour count the panel does not offer is left to the Market's default.
    expect(checkCode({ contact: '+999000000001', expiresInHours: '9999', rate: '' }, m)).toEqual({
      ok: true,
      body: { phone: '+999000000001' },
    });
    expect(checkCode({ contact: '0400 000 000', expiresInHours: '72', rate: 'x' }, m)).toEqual({
      ok: false,
      errors: { contact: 'bad contact', rate: 'bad rate' },
    });
  });

  it('needs a subject and a message for a thread, and a month to close', () => {
    const m = { subject: 'no subject', body: 'no body' };
    expect(checkThread({ subject: ' Fees ', body: ' Hi ', shopId: '' }, m)).toEqual({
      ok: true,
      body: { subject: 'Fees', body: 'Hi' },
    });
    expect(checkThread({ subject: '', body: '', shopId: 's1' }, m)).toEqual({
      ok: false,
      errors: { subject: 'no subject', body: 'no body' },
    });
    expect(checkPeriod({ period: '2026-11' }, 'bad')).toEqual({
      ok: true,
      body: { period: '2026-11' },
    });
    expect(checkPeriod({ period: '2026-13' }, 'bad')).toEqual({
      ok: false,
      errors: { period: 'bad' },
    });
  });
});

describe('agents list', () => {
  it.each(MARKETS)('shows rate, shops and accruals in the $name currency', async (market) => {
    show(
      await AgentsTable({
        agents: [
          agent({ accruedThisMonth: { amount: market.amount, currency: market.currency } }),
          agent({
            agentId: 'not-a-uuid',
            displayName: null,
            email: null,
            status: 'suspended',
          }),
        ],
      }),
    );
    const [first, second] = screen.getAllByRole('row').slice(1) as [HTMLElement, HTMLElement];
    expect(within(first).getByRole('link', { name: 'Samira Haddad' }).getAttribute('href')).toBe(
      `/agents/${AGENT}`,
    );
    expect(within(first).getByText('2.5 %')).toBeTruthy();
    const shown = formatMoney({ amount: market.amount, currency: market.currency }, 'en-AU');
    expect(first.textContent?.replace(/\s/gu, ' ')).toContain(shown.replace(/\s/gu, ' '));
    // Exact minor units: 1234.56 for a 2-decimal currency, 123456 for a 0-decimal one.
    expect(
      within(first).getByText(market.currency === 'AUD' ? /1,234\.56/ : /123,456/),
    ).toBeTruthy();
    // No name from identity: a short account id; a bad id never becomes a link.
    expect(within(second).queryByRole('link')).toBeNull();
    expect(within(second).getByText(shortId(ACCOUNT))).toBeTruthy();
    expect(within(second).getByText('Suspended')).toBeTruthy();
  });

  it('says how to start when there are no agents', async () => {
    show(await AgentsTable({ agents: [] }));
    expect(screen.getByText('No agents yet')).toBeTruthy();
  });
});

describe('statements', () => {
  it('approves an accrued statement after confirming the amount', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    show(
      await StatementsTable({
        statements: [
          statement(),
          statement({ statementId: 'x', status: 'paid', paymentReference: 'BANK-7' }),
        ],
        href: (id) => `/agents/statements/${id}`,
        canSettle: true,
        csrfToken: 'csrf-1',
        agentNames: new Map([[AGENT, 'Samira Haddad']]),
      }),
    );
    const [first, second] = screen.getAllByRole('row').slice(1) as [HTMLElement, HTMLElement];
    expect(within(first).getByRole('link', { name: 'November 2026' }).getAttribute('href')).toBe(
      `/agents/statements/${STATEMENT}`,
    );
    expect(within(first).getByText('12 sales')).toBeTruthy();
    expect(within(second).getByText('Ref. BANK-7')).toBeTruthy();
    expect(within(second).queryByRole('button')).toBeNull();
    fireEvent.click(within(first).getByRole('button', { name: 'Approve: November 2026' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/\$42\.50 becomes due/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve…' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `agents/admin/statements/${STATEMENT}/approve`,
        {},
        'csrf-1',
      ),
    );
  });

  it('records payment of an approved statement with its reference', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    show(
      await StatementsTable({
        statements: [statement({ status: 'approved' })],
        href: (id) => `/agent/statements/${id}`,
        canSettle: true,
        csrfToken: 'csrf-2',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mark paid: November 2026' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid' }));
    expect(within(dialog).getByText('Enter the payment reference.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('Payment reference'), {
      target: { value: ' BANK-9 ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `agents/admin/statements/${STATEMENT}/mark-paid`,
        { paymentReference: 'BANK-9' },
        'csrf-2',
      ),
    );
  });
});

describe('referrals', () => {
  const referral = (over: Partial<Referral> = {}): Referral => ({
    referralId: REFERRAL,
    agentId: AGENT,
    shopId: 'seller-77',
    startsAt: '2026-11-03T00:00:00Z',
    endedAt: null,
    endReason: null,
    ...over,
  });

  it('moves a shop to another active agent', async () => {
    call.mockResolvedValue({ ok: true, status: 201, body: {} });
    const other = '0190a000-0000-7000-8000-00000000a002';
    show(
      await ReferralsTable({
        referrals: [
          referral(),
          referral({
            referralId: 'r2',
            shopId: 'seller-1',
            endedAt: '2026-11-20T00:00:00Z',
            endReason: 'reassigned',
          }),
        ],
        otherAgents: [{ agentId: other, name: 'Omar Ali' }],
        canManage: true,
        csrfToken: 'csrf-3',
      }),
    );
    const [, ended] = screen.getAllByRole('row').slice(1) as [HTMLElement, HTMLElement];
    expect(within(ended).getByText(/Moved to another agent/)).toBeTruthy();
    expect(within(ended).queryByRole('button')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Move: seller-77' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move shop' }));
    expect(within(dialog).getByText('Choose the agent to move the shop to.')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('New agent'), { target: { value: other } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move shop' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `agents/admin/referrals/${REFERRAL}/reassign`,
        { agentId: other },
        'csrf-3',
      ),
    );
  });

  it('shows an agent their shops without any command', async () => {
    show(
      await ReferralsTable({
        referrals: [referral()],
        otherAgents: [],
        canManage: false,
        csrfToken: 'c',
      }),
    );
    expect(screen.getByText('seller-77')).toBeTruthy();
    expect(screen.getByText('Ongoing')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('join codes', () => {
  it('shows a new code once, copies it, and forgets it when closed', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 201,
      body: {
        codeId: 'c1',
        code: 'K7Q2-M9XD',
        contactKind: 'email',
        contactHint: 'ne…@ex…com',
        rateBps: null,
        status: 'issued',
        issuedAt: '2026-12-06T00:00:00Z',
        issuedBy: ACCOUNT,
        expiresAt: '2026-12-09T00:00:00Z',
        redeemedAt: null,
        agentId: null,
      },
    });
    const writeText = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText } });
    show(<IssueCodeButton csrfToken="csrf-4" />);
    fireEvent.click(screen.getByRole('button', { name: 'Issue join code…' }));
    const form = screen.getAllByRole('dialog')[0] as HTMLElement;
    fireEvent.change(within(form).getByLabelText('Email or phone'), {
      target: { value: 'new@example.com' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Issue code' }));
    await waitFor(() => expect(screen.getByTestId('issued-code').textContent).toBe('K7Q2-M9XD'));
    expect(call).toHaveBeenCalledWith(
      'POST',
      'agents/admin/codes',
      { email: 'new@example.com', expiresInHours: 72 },
      'csrf-4',
    );
    expect(screen.getByText(/ne…@ex…com/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('K7Q2-M9XD'));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByTestId('issued-code')).toBeNull();
    expect(screen.queryByText('K7Q2-M9XD')).toBeNull();
  });
});

describe('conversation', () => {
  it('names each author, says You for the reader, and never renders a message as HTML', () => {
    show(
      <MessageList
        me="admin"
        selfAccountId="me"
        names={{ [ACCOUNT]: 'Samira Haddad' }}
        fallback={{ admin: 'Mondapac team', agent: 'Agent' }}
        messages={[
          {
            messageId: 'm1',
            threadId: 't',
            author: 'agent',
            authorAccountId: ACCOUNT,
            body: '<img src=x onerror=alert(1)>',
            createdAt: '2026-12-06T01:00:00Z',
          },
          {
            messageId: 'm2',
            threadId: 't',
            author: 'admin',
            authorAccountId: 'me',
            body: 'On it.',
            createdAt: '2026-12-06T01:05:00Z',
          },
          {
            messageId: 'm3',
            threadId: 't',
            author: 'admin',
            authorAccountId: 'someone-else',
            body: 'Done.',
            createdAt: '2026-12-06T01:06:00Z',
          },
        ]}
      />,
    );
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText(/^Samira Haddad ·/)).toBeTruthy();
    expect(screen.getByText(/^You ·/)).toBeTruthy();
    expect(screen.getByText(/^Mondapac team ·/)).toBeTruthy();
  });

  it('lets an admin take and resolve an open flag; an agent only reads it', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    const flag: IssueFlag = {
      flagId: FLAG,
      threadId: 't',
      agentId: AGENT,
      title: 'Commission missing for October',
      status: 'open',
      raisedBy: 'agent',
      raisedAt: '2026-12-05T00:00:00Z',
      assigneeAccountId: null,
      resolutionNote: null,
      updatedAt: '2026-12-05T00:00:00Z',
    };
    show(await FlagsList({ flags: [flag], canHandle: true, csrfToken: 'csrf-5' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Take it: Commission missing for October' }),
    );
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `agents/admin/flags/${FLAG}/acknowledge`,
        {},
        'csrf-5',
      ),
    );
    expect(
      screen.getByRole('button', { name: 'Resolve: Commission missing for October' }),
    ).toBeTruthy();
    cleanup();
    show(await FlagsList({ flags: [flag], canHandle: false, csrfToken: 'c' }));
    expect(screen.getByText('Open')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('resolves a flag with an optional note and shows the note as plain text', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    const flag: IssueFlag = {
      flagId: FLAG,
      threadId: 't',
      agentId: AGENT,
      title: 'Late payout',
      status: 'acknowledged',
      raisedBy: 'agent',
      raisedAt: '2026-12-05T00:00:00Z',
      assigneeAccountId: 'me',
      resolutionNote: null,
      updatedAt: '2026-12-05T00:00:00Z',
    };
    show(await FlagsList({ flags: [flag], canHandle: true, csrfToken: 'csrf-6' }));
    expect(screen.queryByRole('button', { name: /^Take it/u })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Resolve: Late payout' }));
    fireEvent.change(screen.getByLabelText('Note (optional)'), {
      target: { value: '  Paid on Monday  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Resolve issue' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `agents/admin/flags/${FLAG}/resolve`,
        { note: 'Paid on Monday' },
        'csrf-6',
      ),
    );
    cleanup();
    const note = '<b>Paid</b> on Monday';
    show(
      await FlagsList({
        flags: [{ ...flag, status: 'resolved', resolutionNote: note }],
        canHandle: true,
        csrfToken: 'c',
        side: 'agent',
      }),
    );
    expect(screen.getByText(`Resolution: ${note}`)).toBeTruthy();
    expect(document.querySelector('b')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('live updates', () => {
  it('reads the page again on a fixed poll, and stops when it unmounts', () => {
    vi.useFakeTimers();
    const { unmount } = render(<LiveRefresh />);
    act(() => {
      vi.advanceTimersByTime(POLL_MILLISECONDS * 2);
    });
    expect(router.refresh).toHaveBeenCalledTimes(2);
    unmount();
    act(() => {
      vi.advanceTimersByTime(POLL_MILLISECONDS * 2);
    });
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });
});

describe('joining with a code', () => {
  it('checks the fields before sending anything', () => {
    const rules = { min: 15, max: 128 };
    expect(
      joinErrors(
        { code: 'ab', email: 'x', phone: '0400', displayName: ' ', password: 'short' },
        rules,
      ),
    ).toEqual({
      code: 'code-invalid',
      email: 'email-invalid',
      phone: 'phone-invalid',
      displayName: 'name-required',
      password: 'password-length',
    });
    expect(codeOf(' k7q2-m9xd ')).toBe('K7Q2M9XD');
  });

  it('joins, keeps the code out of the URL and sends the agent to sign in', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 201,
      body: { code: 'agents.joined', agentId: AGENT },
    });
    show(<JoinForm passwordMin={15} passwordMax={128} />);
    // Submitted before scripts run, the browser must POST: never the code in a GET query.
    expect(document.querySelector('form')?.getAttribute('method')).toBe('post');
    fireEvent.change(screen.getByLabelText('Join code'), { target: { value: 'k7q2-m9xd' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.com' } });
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Samira' } });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'a long enough passphrase' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('POST', 'agents/join', {
        code: 'K7Q2M9XD',
        email: 'new@example.com',
        displayName: 'Samira',
        password: 'a long enough passphrase',
      }),
    );
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/agent/sign-in?notice=joined'),
    );
  });

  it('says a refused code in words and clears the password', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 422, code: 'agents.code-rejected' } });
    show(<JoinForm passwordMin={15} passwordMax={128} />);
    fireEvent.change(screen.getByLabelText('Join code'), { target: { value: 'WRONG-CODE' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.com' } });
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Samira' } });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'a long enough passphrase' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() => expect(screen.getByText(/That code doesn't work/)).toBeTruthy());
    expect(screen.getByLabelText<HTMLInputElement>('Password').value).toBe('');
    expect(router.replace).not.toHaveBeenCalled();
  });
});
