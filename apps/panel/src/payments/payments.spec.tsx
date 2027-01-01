// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  notFound: () => {
    throw new Error('not-found');
  },
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../server/server-fetch.ts', () => ({ serverGet: vi.fn() }));
vi.mock('../server/session.ts', () => ({ requireSession: vi.fn() }));
vi.mock('../server/admin-shell.tsx', () => ({
  AdminShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('next-intl/server', () => ({
  getTranslations: (namespace?: string) =>
    Promise.resolve(createTranslator({ locale: 'en-AU', messages, namespace: namespace as never })),
  getLocale: () => Promise.resolve('en-AU'),
  getTimeZone: () => Promise.resolve('Australia/Brisbane'),
}));

import PaymentAccountPage from '../../app/(shell)/billing/accounts/[merchantId]/page.tsx';
import { callApi } from '../api/client.ts';
import { NoticeProvider } from '../ops/notice.tsx';
import { relay } from '../server/bff.ts';
import type { PanelConfig } from '../server/config.ts';
import { serverGet } from '../server/server-fetch.ts';
import { requireSession } from '../server/session.ts';
import { cardsOf } from '../settings/pages.ts';
import type { SettingLeaf } from '../settings/types.ts';
import { displayOf, valueOf } from '../settings/units.ts';
import { AccountsTable } from './accounts-table.tsx';
import { minorOf } from './amount.ts';
import { CreditHoldCard } from './credit-hold-card.tsx';
import { MethodsCard } from './methods-card.tsx';
import { RefundButton, TermsRequestButton, TopUpButton } from './money-actions.tsx';
import { StatementPayment } from './statement-payment.tsx';
import { ApprovalsTable, pendingFirst } from './tables.tsx';
import {
  PAYMENT_KEYS,
  type ApprovalRow,
  type ChargeRow,
  type PaymentAccountDetail,
  type PaymentAccountRow,
  type PaymentMethodRow,
} from './types.ts';

const call = vi.mocked(callApi);
const get = vi.mocked(serverGet);
const MERCHANT = '0190a000-0000-7000-8000-0000000000e1';
const OTHER = '0190a000-0000-7000-8000-0000000000e2';
const ID = '0190a000-0000-7000-8000-0000000000f1';
const ME = '0190a000-0000-7000-8000-0000000000a1';

const account: PaymentAccountRow = {
  id: ID,
  merchantId: MERCHANT,
  gateway: 'stripe',
  hasCustomer: true,
  currency: 'AUD',
  terms: 'postpaid',
  termsDays: 7,
  creditLimit: '500000',
  autoCharge: true,
  defaultMethodId: null,
  manualHold: 'none',
  manualHoldReason: null,
  ruleHold: null,
  held: false,
  heldSince: null,
  reviewedAt: null,
  createdAt: '2026-12-01T00:00:00Z',
  version: 1,
};
const charge: ChargeRow = {
  id: ID,
  merchantId: MERCHANT,
  purpose: 'statement',
  statementId: ID,
  amount: '12345',
  currency: 'AUD',
  via: 'gateway',
  gateway: 'stripe',
  status: 'succeeded',
  attempts: 1,
  nextAttemptAt: null,
  failureCode: null,
  overpaid: false,
  refunded: '345',
  requestedBy: 'system',
  reference: null,
  createdAt: '2026-12-20T00:00:00Z',
  settledAt: '2026-12-20T00:00:00Z',
};
const method: PaymentMethodRow = {
  id: ID,
  kind: 'becs',
  brand: null,
  last4: '3456',
  expMonth: null,
  expYear: null,
  isDefault: false,
  createdAt: '2026-12-01T00:00:00Z',
};
const approval = (over: Partial<ApprovalRow>): ApprovalRow => ({
  id: ID,
  kind: 'refund',
  merchantId: MERCHANT,
  targetId: ID,
  payload: { amount: '500', currency: 'AUD' },
  reason: 'Damaged',
  status: 'pending',
  requestedBy: OTHER,
  requestedAt: '2026-12-21T00:00:00Z',
  decidedBy: null,
  decidedAt: null,
  decisionNote: null,
  ...over,
});
const detail: PaymentAccountDetail = {
  ...account,
  methods: [method],
  walletBalance: '0',
  openFees: '1000',
  unpaid: '2500',
  charges: [charge, { ...charge, id: OTHER, status: 'shadow', refunded: '0' }],
  walletEntries: [],
  approvals: [approval({})],
  gatewayReady: false,
};

const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <NoticeProvider>{node}</NoticeProvider>
  </NextIntlClientProvider>
);
async function show(node: ReactNode | Promise<ReactElement | null>) {
  render(wrap(await node));
}
const dialogNamed = (name: string | RegExp) => within(screen.getByRole('dialog', { name }));
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom has no modal <dialog>.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('the accounts list', () => {
  it('names the hold reason and notes what only shadow rules would hold', async () => {
    await show(
      AccountsTable({
        rows: [
          { ...account, held: true, ruleHold: 'overdue' },
          { ...account, id: OTHER, merchantId: OTHER, ruleHold: 'credit-limit' },
        ],
        merchants: new Map([[MERCHANT, 'Halal Co']]),
        held: false,
      }),
    );
    expect(screen.getByRole('link', { name: 'Halal Co' }).getAttribute('href')).toBe(
      `/billing/accounts/${MERCHANT}`,
    );
    expect(screen.getByText('overdue statement')).toBeTruthy();
    expect(screen.getByText('Would hold: over the credit limit')).toBeTruthy();
  });
});

describe('amounts follow the currency’s own decimals', () => {
  it('reads AUD with two and JPY with none', () => {
    expect(minorOf('12.5', 'AUD')).toBe('1250');
    expect(minorOf('1250', 'JPY')).toBe('1250');
    expect(minorOf('12.5', 'JPY')).toBeNull();
    expect(minorOf('-1', 'AUD')).toBeNull();
    expect(minorOf('', 'AUD')).toBeNull();
  });
});

describe('the dialogs', () => {
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it('asks for an amount above zero, then tops up in minor units', async () => {
    call.mockResolvedValue(ok({ ...charge, status: 'processing' }));
    await show(<TopUpButton merchantId={MERCHANT} currency="JPY" csrfToken="csrf" />);
    press('Top up wallet');
    const dialog = dialogNamed('Top up the wallet');
    for (const bad of ['0', '10.5']) {
      fireEvent.change(dialog.getByLabelText('Amount (JPY)'), { target: { value: bad } });
      fireEvent.click(dialog.getByRole('button', { name: 'Charge and top up' }));
      expect(dialog.getByText(/above zero/)).toBeTruthy();
    }
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText('Amount (JPY)'), { target: { value: '5000' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Charge and top up' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `billing/admin/payments/accounts/${MERCHANT}/top-ups`,
      { amount: '5000' },
      'csrf',
    );
  });

  it('keeps a refund within what is left and needs a reason', async () => {
    await show(<RefundButton charge={charge} csrfToken="csrf" />);
    press('Request refund of $123.45');
    const dialog = dialogNamed('Request a refund');
    expect(dialog.getByLabelText<HTMLInputElement>('Amount (AUD)').value).toBe('120.00');
    fireEvent.change(dialog.getByLabelText('Amount (AUD)'), { target: { value: '120.01' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Send for approval' }));
    expect(dialog.getByText('At most $120.00 can be refunded.')).toBeTruthy();
    expect(dialog.getByText('Enter a reason.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('sends a terms request with the account’s values', async () => {
    call.mockResolvedValue(ok({}));
    await show(
      <TermsRequestButton
        merchantId={MERCHANT}
        current={account}
        gateways={['stripe']}
        csrfToken="csrf"
      />,
    );
    press('Change terms');
    const dialog = dialogNamed('Request new terms');
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Agreed' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call.mock.calls[0]?.[2]).toEqual({
      terms: 'postpaid',
      termsDays: 7,
      creditLimit: '500000',
      autoCharge: true,
      gateway: 'stripe',
      reason: 'Agreed',
    });
  });

  it('needs a reason to hold, and shows the API’s refusal', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 404, code: 'payments.account-not-found' },
    });
    await show(
      <CreditHoldCard
        merchantId={MERCHANT}
        held={false}
        manualHold="none"
        manualHoldReason={null}
        ruleHold="overdue"
        canManage
        csrfToken="csrf"
      />,
    );
    expect(screen.getByText(/Recorded only/)).toBeTruthy();
    press('Hold bookings');
    const dialog = dialogNamed('Hold bookings');
    fireEvent.click(dialog.getByRole('button', { name: 'Hold bookings' }));
    expect(dialog.getByText('Enter a reason.')).toBeTruthy();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Dispute' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Hold bookings' }));
    expect(await dialog.findByText('This payment account was not found.')).toBeTruthy();
  });

  it('confirms before removing a method, and opens a redirect setup as a link too', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    call.mockResolvedValueOnce(
      ok({ setup: { kind: 'redirect', url: 'https://gateway.test/s', expiresAt: null } }),
    );
    await show(
      <MethodsCard
        merchantId={MERCHANT}
        methods={[method]}
        canManage
        gatewayReady
        csrfToken="csrf"
      />,
    );
    press('Add method');
    const link = await screen.findByRole('link', { name: 'Open the page again' });
    expect(link.getAttribute('href')).toBe('https://gateway.test/s');
    expect(open).toHaveBeenCalled();
    press('Remove: Bank account ••••3456');
    expect(call).toHaveBeenCalledTimes(1);
    call.mockResolvedValueOnce(ok({}));
    fireEvent.click(
      dialogNamed('Remove Bank account ••••3456?').getByRole('button', { name: 'Remove' }),
    );
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(2));
    expect(call).toHaveBeenLastCalledWith(
      'DELETE',
      `billing/admin/payments/accounts/${MERCHANT}/methods/${ID}`,
      undefined,
      'csrf',
    );
    open.mockRestore();
  });

  it('offers the token field for a sandbox card form only', async () => {
    for (const environment of ['sandbox', 'production'] as const) {
      call.mockResolvedValueOnce(
        ok({ kind: 'card-form', applicationId: 'a', locationId: 'l', environment }),
      );
      await show(
        <MethodsCard merchantId={MERCHANT} methods={[]} canManage gatewayReady csrfToken="csrf" />,
      );
      press('Add method');
      await screen.findByText(/merchant portal,/);
      expect(screen.queryByLabelText('Sandbox source token') !== null).toBe(
        environment === 'sandbox',
      );
      cleanup();
    }
  });
});

describe('two-admin requests', () => {
  const table = (rows: readonly ApprovalRow[], canDecide: boolean) =>
    ApprovalsTable({
      approvals: rows,
      merchants: null,
      accountId: ME,
      canDecide,
      currency: 'AUD',
      csrfToken: 'csrf',
    });

  it('lets the asker only withdraw, and another admin only decide', async () => {
    await show(table([approval({ requestedBy: ME })], true));
    expect(screen.getByRole('button', { name: 'Withdraw: Refund' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
    cleanup();
    await show(table([approval({})], true));
    expect(screen.getByRole('button', { name: 'Approve: Refund' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Withdraw/ })).toBeNull();
    cleanup();
    await show(table([approval({})], false));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('sends the decision with its note', async () => {
    call.mockResolvedValue(ok({}));
    await show(table([approval({})], true));
    fireEvent.click(screen.getByRole('button', { name: 'Reject: Refund' }));
    const dialog = dialogNamed('Reject: Refund');
    fireEvent.change(dialog.getByLabelText(/Note/), { target: { value: 'No' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `billing/admin/payments/approvals/${ID}/decision`,
      { decision: 'rejected', note: 'No' },
      'csrf',
    );
  });

  it('puts pending requests first', () => {
    const rows = [approval({ id: '1', status: 'approved' }), approval({ id: '2' })];
    expect(pendingFirst(rows).map((row) => row.id)).toEqual(['2', '1']);
  });
});

describe('a statement’s payment area', () => {
  const area = (permissionKeys: readonly string[], issued = true) =>
    StatementPayment({
      statementId: ID,
      merchantId: MERCHANT,
      issued,
      permissionKeys,
      csrfToken: 'csrf',
    });
  const all = Object.values(PAYMENT_KEYS);

  it('is absent for a draft or without a payment key', async () => {
    expect(await area(all, false)).toBeNull();
    expect(await area(['billing.statement.view'])).toBeNull();
  });

  it('offers both actions when nothing was charged', async () => {
    get.mockResolvedValue({ kind: 'ok', body: { charges: [] } });
    await show(area(all));
    expect(screen.getByRole('button', { name: 'Charge now' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Record paid outside Drive' })).toBeTruthy();
  });

  it('offers neither once the statement is paid', async () => {
    get.mockResolvedValue({ kind: 'ok', body: { charges: [charge] } });
    await show(area(all));
    expect(screen.getByText('Paid')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('the account page', () => {
  /** The page nests async server components, so it is rendered by React's server renderer. */
  async function page(permissionKeys: readonly string[], query: Record<string, string> = {}) {
    vi.mocked(requireSession).mockResolvedValue({
      kind: 'ok',
      session: { accountId: ME, permissionKeys, csrfToken: 'csrf' } as never,
    });
    get.mockResolvedValue({ kind: 'ok', body: detail });
    const element = await PaymentAccountPage({
      params: Promise.resolve({ merchantId: MERCHANT }),
      searchParams: Promise.resolve(query),
    });
    const { renderToReadableStream } = await import('react-dom/server.edge');
    const stream = await renderToReadableStream(wrap(element));
    await stream.allReady;
    const host = document.createElement('div');
    host.innerHTML = await new Response(stream).text();
    return {
      text: host.textContent ?? '',
      buttons: [...host.querySelectorAll('button')].map((button) => button.textContent),
    };
  }

  it('shows a viewer the account without a single action', async () => {
    const { text, buttons } = await page([PAYMENT_KEYS.view], { setup: 'done' });
    expect(text).toContain('Stripe is not set up here');
    expect(text).toContain('$25.00');
    expect(text).toContain('Would charge');
    expect(text).toContain('Bank account ••••3456');
    expect(text).toContain('Method setup finished');
    expect(buttons).toEqual([]);
  });

  it('adds the actions of each key', async () => {
    const { buttons } = await page(Object.values(PAYMENT_KEYS));
    expect(buttons).toEqual(
      expect.arrayContaining([
        'Change terms',
        'Add method',
        'Hold bookings',
        'Request refund',
        'Approve',
      ]),
    );
    // Postpaid: no wallet to top up.
    expect(buttons).not.toContain('Top up wallet');
  });

  it('says no access without the view key', async () => {
    const { text } = await page([]);
    expect(text).toContain('have access to payments');
    expect(get).not.toHaveBeenCalled();
  });
});

describe('Settings > Payments', () => {
  const leaf = (path: string): SettingLeaf => ({ path, kind: 'list', value: 1, defaultValue: 1 });

  it('lays out the six cards', () => {
    const cards = cardsOf(
      'payments',
      [
        'payments.gateways',
        'payments.defaultTerms',
        'payments.autoCharge',
        'payments.creditLimit',
        'payments.topUp.min',
        'payments.autoTopUp.amount',
        'payments.refundDays',
      ].map(leaf),
    );
    expect(cards.map((card) => card.id)).toEqual([
      'payments-gateways',
      'payments-terms',
      'payments-auto',
      'payments-credit',
      'payments-wallet',
      'payments-refunds',
    ]);
    // Every card has its own title (an id starting with "pay-" is a courier vehicle's).
    for (const card of cards) {
      expect(messages.settings.card).toHaveProperty(card.titleKey.replace('settings.card.', ''));
      expect(card.titleKey).toBe(`settings.card.${card.id}`);
    }
  });

  it('keeps the order of gateways and refuses unknown or repeated codes', () => {
    expect(displayOf('gateways', ['square', 'stripe'], 'AUD')).toBe('square, stripe');
    expect(valueOf('gateways', 'Square, stripe', 'AUD')).toEqual(['square', 'stripe']);
    expect(valueOf('gateways', '', 'AUD')).toEqual([]);
    expect(valueOf('gateways', 'paypal', 'AUD')).toBeNull();
    expect(valueOf('gateways', 'stripe, stripe', 'AUD')).toBeNull();
    expect(valueOf('methods', '', 'AUD')).toBeNull();
    expect(valueOf('day-list', '1, 3, 7', 'AUD')).toEqual([1, 3, 7]);
    expect(valueOf('day-list', '0', 'AUD')).toBeNull();
    expect(valueOf('day-list', '1,2,3,4,5,6,7', 'AUD')).toBeNull();
  });
});

describe('relay: payments (package 105)', () => {
  const config: PanelConfig = {
    apiBaseUrl: 'http://api.test',
    hosts: [
      { origin: 'http://admin.localhost:3002', host: 'admin.localhost:3002', marketId: 'ZZ' },
    ],
    passwordMinLength: 15,
    passwordMaxLength: 128,
    marketName: 'Zedland',
    locale: 'en',
    supportEmail: 'support@example.com',
    clientAddressKey: null,
    timeZone: 'Pacific/Auckland',
  };
  const send = async (method: string, path: string, origin = 'http://admin.localhost:3002') => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}')));
    const request = new Request(`http://admin.localhost:3002/api/${path}`, {
      method,
      headers: {
        host: 'admin.localhost:3002',
        origin,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      },
      ...(method === 'GET' ? {} : { body: '{}' }),
    });
    const answer = await relay(config, request, path.split('/'), fetchFn);
    return answer.status;
  };
  const base = 'billing/admin/payments';

  it('forwards exactly the contract’s writes, same origin only', async () => {
    const posts = [
      'accounts',
      `accounts/${MERCHANT}/method-setup`,
      `accounts/${MERCHANT}/methods`,
      `accounts/${MERCHANT}/methods/refresh`,
      `accounts/${MERCHANT}/methods/${ID}/default`,
      `accounts/${MERCHANT}/credit-hold`,
      `accounts/${MERCHANT}/top-ups`,
      `accounts/${MERCHANT}/terms-requests`,
      `statements/${ID}/charge`,
      `statements/${ID}/mark-paid-requests`,
      `charges/${ID}/refund-requests`,
      `approvals/${ID}/decision`,
      `approvals/${ID}/withdraw`,
    ];
    for (const path of posts) expect(await send('POST', `${base}/${path}`), path).toBe(200);
    expect(await send('DELETE', `${base}/accounts/${MERCHANT}/methods/${ID}`)).toBe(200);
    expect(await send('POST', `${base}/accounts`, 'http://evil.test')).toBe(403);
    expect(await send('DELETE', `${base}/accounts/${MERCHANT}`)).toBe(404);
    expect(await send('POST', `${base}/accounts/abc/top-ups`)).toBe(404);
    // The lists are read by the page server, never through the browser's relay.
    expect(await send('GET', `${base}/accounts`)).toBe(404);
  });
});
