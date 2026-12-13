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
import { IssueStatementButton } from './issue-button.tsx';
import { PrepareStatementButton } from './prepare-dialog.tsx';

const call = vi.mocked(callApi);
const MERCHANT = '0190a000-0000-7000-8000-0000000000aa';
const STATEMENT = '0190a000-0000-7000-8000-0000000000bb';

const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <NoticeProvider>{node}</NoticeProvider>
    </NextIntlClientProvider>,
  );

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

describe('prepare statement dialog', () => {
  const show = () =>
    wrap(
      <PrepareStatementButton
        merchants={[{ id: MERCHANT, name: 'Mondapac marketplace' }]}
        today="2026-12-13"
        csrfToken="csrf-1"
      />,
    );
  const open = () =>
    fireEvent.click(screen.getAllByRole('button', { name: 'Prepare statement' })[0]!);

  it('suggests the last ended week and opens the statement it prepared', async () => {
    call.mockResolvedValue({ ok: true, status: 201, body: { id: STATEMENT } });
    show();
    open();
    expect(screen.getByLabelText<HTMLInputElement>('First day').value).toBe('2026-11-30');
    fireEvent.click(screen.getAllByRole('button', { name: 'Prepare statement' }).at(-1)!);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      'billing/admin/statements',
      { merchantId: MERCHANT, period: 'week', periodStart: '2026-11-30' },
      'csrf-1',
    );
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(`/billing/statements/${STATEMENT}`),
    );
  });

  it('suggests the last month for a month and refuses a start that is not the 1st', () => {
    show();
    open();
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'month' } });
    expect(screen.getByLabelText<HTMLInputElement>('First day').value).toBe('2026-11-01');
    fireEvent.change(screen.getByLabelText('First day'), { target: { value: '2026-11-15' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Prepare statement' }).at(-1)!);
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByText(/A month starts on the 1st/)).toBeTruthy();
  });

  it('shows the API refusal in words', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'statement.already-issued' },
    });
    show();
    open();
    fireEvent.click(screen.getAllByRole('button', { name: 'Prepare statement' }).at(-1)!);
    await waitFor(() => expect(screen.getByText(/already issued/)).toBeTruthy());
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe('issue statement button', () => {
  it('is disabled while the period is open and says why', () => {
    wrap(
      <IssueStatementButton statementId={STATEMENT} version={2} periodOpen csrfToken="csrf-1" />,
    );
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Issue statement' }).disabled,
    ).toBe(true);
    expect(screen.getByText(/period has not ended yet/)).toBeTruthy();
  });

  it('asks first, then issues with the version that was read', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    wrap(
      <IssueStatementButton
        statementId={STATEMENT}
        version={2}
        periodOpen={false}
        csrfToken="csrf-1"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Issue statement' }));
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Issue statement' }).at(-1)!);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `billing/admin/statements/${STATEMENT}/issue`,
      { expectedVersion: 2 },
      'csrf-1',
    );
    await waitFor(() => expect(screen.getByText('Statement issued.')).toBeTruthy());
  });

  it('keeps the dialog open with the refusal when the period is still open', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 422, code: 'statement.period-open' } });
    wrap(
      <IssueStatementButton
        statementId={STATEMENT}
        version={2}
        periodOpen={false}
        csrfToken="csrf-1"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Issue statement' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Issue statement' }).at(-1)!);
    await waitFor(() => expect(screen.getByText(/cannot be issued/)).toBeTruthy());
  });
});
