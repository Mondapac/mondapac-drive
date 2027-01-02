// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { formatMoney } from '../ops/money.ts';
import { NoticeProvider } from '../ops/notice.tsx';
import { cardsOf } from '../settings/pages.ts';
import { SecondFactorCard } from './account-forms.tsx';
import { SignInForm, signUpErrors, SignUpForm } from './auth-forms.tsx';
import { BookForm } from './book-form.tsx';
import {
  bookingBodyOf,
  bookingErrors,
  EMPTY_BOOKING,
  gramsOf,
  instantIn,
  prefillOf,
  quoteBodyOf,
  type BookingValues,
} from './booking.ts';
import { NewKeyButton } from './developer-actions.tsx';
import { safeLink } from './detail-view.tsx';
import { CSV_COLUMNS, ImportPanel, MAX_CSV_BYTES } from './import-panel.tsx';
import { merchantNav } from './portal-nav.ts';
import { apiPath, listHref, listQueryOf } from './query.ts';
import { canSee, portalRole } from './roles.ts';
import type { Features } from './types.ts';

const call = vi.mocked(callApi);
const ALL: Features = {
  bulkImport: true,
  scheduledOrders: true,
  apiKeys: true,
  webhooks: true,
  plugins: true,
  billing: false,
};
const NONE: Features = {
  bulkImport: false,
  scheduledOrders: false,
  apiKeys: false,
  webhooks: false,
  plugins: false,
  billing: false,
};
// AU (AUD, Brisbane, no daylight saving) and the synthetic ZZ (a 0-decimal currency).
const MARKETS = [
  { name: 'AU', zone: 'Australia/Brisbane', currency: 'AUD' },
  { name: 'ZZ', zone: 'Pacific/Auckland', currency: 'JPY' },
] as const;

const booking: BookingValues = {
  ...EMPTY_BOOKING,
  externalReference: 'A-1',
  pickup: {
    address: '1 Long Street',
    postcode: '4000',
    contactName: 'Sam',
    contactPhone: '+61 400 000 000',
    notes: '',
  },
  dropoff: {
    address: '2 Short Road',
    postcode: '4101',
    contactName: 'Ali',
    contactPhone: '0400 000 001',
    notes: 'Back door',
  },
  weight: '2.5',
  volume: '10',
};

function show(node: ReactElement, timeZone = 'Australia/Brisbane') {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone={timeZone}>
      <NoticeProvider>{node}</NoticeProvider>
    </NextIntlClientProvider>,
  );
}
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('roles and features', () => {
  it('reads the role codes, unknown as viewer', () => {
    expect(portalRole('merchant-owner')).toBe('owner');
    expect(portalRole('manager')).toBe('manager');
    expect(portalRole('merchant-root')).toBe('viewer');
  });

  it('hides screens by role and by feature', () => {
    const ids = (role: 'owner' | 'manager' | 'viewer', features: Features) =>
      merchantNav(role, features).map((item) => item.id);
    expect(ids('owner', ALL)).toEqual([
      'home',
      'book',
      'import',
      'deliveries',
      'team',
      'developers',
      'account',
    ]);
    expect(ids('viewer', ALL)).toEqual(['home', 'deliveries', 'account']);
    expect(ids('owner', NONE)).toEqual(['home', 'book', 'deliveries', 'team', 'account']);
    expect(canSee('developers', 'manager', { ...NONE, webhooks: true })).toBe(true);
    expect(canSee('developers', 'manager', { ...NONE, apiKeys: true })).toBe(false);
  });
});

describe('booking', () => {
  it('reads kilograms exactly', () => {
    expect(gramsOf('2.5')).toBe(2500);
    expect(gramsOf('0,001')).toBe(1);
    expect(gramsOf('0')).toBeNull();
    expect(gramsOf('abc')).toBeNull();
  });

  it('turns a Market local time into an instant, across daylight saving', () => {
    expect(instantIn('2027-01-01T09:00', 'Australia/Brisbane')).toBe('2026-12-31T23:00:00.000Z');
    expect(instantIn('2027-01-01T09:00', 'Pacific/Auckland')).toBe('2026-12-31T20:00:00.000Z');
    expect(instantIn('2027-07-01T09:00', 'Pacific/Auckland')).toBe('2027-06-30T21:00:00.000Z');
    expect(instantIn('tomorrow', 'UTC')).toBeNull();
  });

  it('builds the quote and booking bodies, and prefills from a past delivery', () => {
    expect(bookingErrors(booking)).toEqual({});
    expect(quoteBodyOf(booking, 'UTC')).toEqual({
      pickup: { postcode: '4000', address: '1 Long Street' },
      dropoff: { postcode: '4101', address: '2 Short Road' },
      parcel: { weightGrams: 2500, volumeLitres: 10, temperature: 'ambient' },
      mode: 'on_demand',
    });
    const body = bookingBodyOf(booking, 'UTC', '1250');
    expect(body.expectedTotal).toBe('1250');
    expect(body.pickup).not.toHaveProperty('notes');
    expect(body.dropoff.notes).toBe('Back door');
    expect(
      prefillOf({
        pickup: { ...booking.pickup },
        parcel: { weightGrams: 2500, volumeLitres: 10, temperature: 'frozen' },
      }),
    ).toMatchObject({ weight: '2.5', temperature: 'frozen', externalReference: '' });
  });

  it('wants a window that ends after it starts', () => {
    const errors = bookingErrors({
      ...booking,
      mode: 'scheduled',
      windowStart: '2027-01-02T10:00',
      windowEnd: '2027-01-02T09:00',
    });
    expect(errors).toEqual({ windowEnd: 'window-end' });
  });

  it.each(MARKETS)('$name: quotes first, then books the quoted total', async (market) => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        vehicle: 'car',
        distanceMetres: 5200,
        distanceEstimated: false,
        total: { amount: '1250', currency: market.currency },
        tax: { amount: '114', currency: market.currency },
      },
    });
    call.mockResolvedValueOnce({ ok: true, status: 201, body: { id: 'd1' } });
    show(<BookForm initial={booking} scheduled={false} csrfToken="c" />, market.zone);
    press('Get price');
    const total = formatMoney({ amount: '1250', currency: market.currency }, 'en-AU');
    await waitFor(() => expect(document.body.textContent).toContain(total));
    press('Confirm and book');
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith('/merchant/deliveries/d1?booked=1'),
    );
    expect(call.mock.calls[1]![2]).toMatchObject({
      expectedTotal: '1250',
      externalReference: 'A-1',
      idempotencyKey: expect.any(String) as string,
    });
  });

  it('shows field errors tied to their inputs and sends nothing', () => {
    show(<BookForm initial={EMPTY_BOOKING} scheduled csrfToken="c" />);
    press('Get price');
    const input = screen.getByLabelText('Your order reference (optional)');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    const address = screen.getAllByLabelText('Street address')[0]!;
    expect(address.getAttribute('aria-invalid')).toBe('true');
    expect(address.getAttribute('aria-describedby')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });
});

describe('deliveries list query', () => {
  it('keeps only closed shapes and asks the API for the tab statuses', () => {
    const query = listQueryOf({ tab: 'waiting', from: 'x', after: '../../x', q: ' ref ' });
    expect(query).toEqual({ tab: 'waiting', q: 'ref', from: '', to: '', after: '' });
    expect(apiPath(query)).toBe(
      'merchant-portal/deliveries?limit=25&status=DISPATCHING%2CSCHEDULED&q=ref',
    );
    expect(listHref(listQueryOf({}))).toBe('/merchant/deliveries');
  });

  it('makes only http links clickable', () => {
    expect(safeLink('https://track.example/x')).toBe('https://track.example/x');
    expect(safeLink('javascript:alert(1)')).toBeNull();
    expect(safeLink(null)).toBeNull();
  });
});

describe('sign-in and sign-up', () => {
  it('asks for the code when a second factor is required, without putting it in the URL', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { code: 'second-factor-required', challengeId: 'ch1' },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { code: 'signed-in' } });
    show(<SignInForm notice={null} signUpOpen />);
    type('Email', 'a@b.co');
    type('Password', 'long-password-here');
    press('Sign in');
    await waitFor(() => expect(screen.getByLabelText('Code')).toBeTruthy());
    type('Code', '123456');
    press('Verify');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/merchant'));
    expect(call.mock.calls[1]![2]).toEqual({ challengeId: 'ch1', code: '123456' });
    expect(window.location.href).not.toContain('123456');
  });

  it('asks for a business number only where the Market requires it', () => {
    const values = {
      businessName: 'Shop',
      businessNumber: '',
      displayName: 'Sam',
      email: 'a@b.co',
      phone: '',
      password: 'a'.repeat(15),
    };
    const rules = { min: 15, max: 128 };
    expect(signUpErrors(values, { ...rules, numberRequired: false })).toEqual({});
    expect(signUpErrors(values, { ...rules, numberRequired: true })).toEqual({
      businessNumber: 'number-required',
    });
  });

  it.each([
    ['AU', { kind: 'abn', required: true }, 'ABN'],
    ['ZZ', { kind: 'none', required: false }, null],
  ] as const)('%s: labels the business number from the Market', (_, businessNumber, label) => {
    show(
      <SignUpForm
        config={{ signUpMode: 'open', businessNumber, secondFactor: 'off' }}
        passwordMin={15}
        passwordMax={128}
      />,
    );
    expect(screen.queryByLabelText(/ABN|Business number/) !== null).toBe(label !== null);
  });
});

describe('secrets shown once', () => {
  it('shows a new key in a dialog and drops it on close', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 201, body: { key: 'mk1_secret_value' } });
    show(<NewKeyButton csrfToken="c" />);
    press('New API key');
    type('Name', 'Shop');
    press('Create key');
    await waitFor(() => expect(screen.getByTestId('secret').textContent).toBe('mk1_secret_value'));
    press('Done');
    expect(screen.queryByTestId('secret')).toBeNull();
  });

  it('enrols a second factor and shows the recovery codes once', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { otpauthUri: 'otpauth://totp/x?secret=ABC', secret: 'ABC' },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { recoveryCodes: ['r1', 'r2'] } });
    show(<SecondFactorCard enrolled={false} required={false} csrfToken="c" />);
    press('Set up two-step sign-in');
    expect(call).not.toHaveBeenCalled();
    type('Current password', 'my password');
    press('Set up two-step sign-in');
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'identity/merchant-user/second-factor/enrol',
        { password: 'my password' },
        'c',
      ),
    );
    await waitFor(() => expect(screen.getByTestId('totp-secret').textContent).toBe('ABC'));
    type('Code', '000000');
    press('Confirm code');
    await waitFor(() => expect(screen.getByText('r1')).toBeTruthy());
    expect(router.refresh).not.toHaveBeenCalled();
    press('I saved them');
    expect(screen.queryByText('r1')).toBeNull();
    expect(router.refresh).toHaveBeenCalled();
  });
});

describe('CSV import', () => {
  it('names the missing column of a refused file and offers the template columns', async () => {
    expect(CSV_COLUMNS).toHaveLength(19);
    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 400,
        code: 'csv.missing-column',
        details: { column: 'temperature' } as never,
      },
    });
    show(<ImportPanel maxRows={null} csrfToken="c" />);
    expect(screen.getByRole('button', { name: 'Download CSV template' })).toBeTruthy();
    const file = new File(['a'], 'orders.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: () => Promise.resolve('a') });
    fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [file] } });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Check the file' }).hasAttribute('disabled')).toBe(
        false,
      ),
    );
    press('Check the file');
    await waitFor(() =>
      expect(screen.getByText('The column temperature is missing.')).toBeTruthy(),
    );
  });

  const choose = (text: string, size?: number) => {
    const file = new File([text], 'orders.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: () => Promise.resolve(text) });
    if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
    fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [file] } });
  };

  it('checks with a dry run and books only a clean file', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        rows: [
          { row: 1, ok: true, externalReference: 'A' },
          { row: 2, ok: false, externalReference: 'B', error: 'service-area.not-served' },
        ],
      },
    });
    show(<ImportPanel maxRows={200} csrfToken="c" />);
    choose('a,b');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Check the file' }).hasAttribute('disabled')).toBe(
        false,
      ),
    );
    press('Check the file');
    await waitFor(() => expect(screen.getByRole('table')).toBeTruthy());
    expect(call.mock.calls[0]![2]).toEqual({ csv: 'a,b', dryRun: true });
    expect(
      within(screen.getByRole('table')).getByText('We do not deliver between these places yet.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Book \d/ })).toBeNull();
  });

  it('refuses a file over the cap before reading it', () => {
    show(<ImportPanel maxRows={null} csrfToken="c" />);
    choose('x', MAX_CSV_BYTES + 1);
    expect(screen.getByText(/larger than 512 KB/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });
});

describe('settings page (section merchant-portal)', () => {
  const t = createTranslator({ locale: 'en-AU', messages });
  const leaf = (path: string) => ({ path, kind: 'text' as const, value: 1, defaultValue: 1 });

  it('lays out access, features and limits, every field and choice named', () => {
    const paths = [
      'signUpMode',
      'secondFactor',
      'businessNumberRequired',
      'features.bulkImport',
      'features.scheduledOrders',
      'features.apiKeys',
      'features.webhooks',
      'features.plugins',
      'features.billing',
      'maxImportRows',
      'maxTeamMembers',
      'verifyLinkHours',
      'inviteLinkHours',
    ].map((name) => leaf(`merchantPortal.${name}`));
    const cards = cardsOf('merchant-portal', paths);
    expect(cards.map((card) => card.id)).toEqual([
      'portal-access',
      'portal-features',
      'portal-limits',
    ]);
    expect(cards.flatMap((card) => card.fields)).toHaveLength(13);
    for (const card of cards) {
      expect(t(card.titleKey as never)).not.toContain('settings.');
      for (const spec of card.fields) {
        expect(t(spec.labelKey as never)).not.toContain('settings.');
        expect(t(spec.helpKey as never)).not.toContain('settings.');
        const id = spec.labelKey.slice('settings.field.'.length);
        for (const choice of spec.choices ?? []) {
          expect(t(`settings.choice.${id}.${choice}` as never)).not.toContain('settings.');
        }
      }
    }
  });
});
