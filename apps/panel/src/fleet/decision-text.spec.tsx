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
import { DecisionButton, decisionBody, type DecisionField } from './decision-button.tsx';

const call = vi.mocked(callApi);
const PATH = 'fleet/admin/couriers/c1/messages';
const text: DecisionField = { kind: 'text', name: 'text', label: 'Message', maxLength: 10 };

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

describe('decision text field', () => {
  it('takes trimmed text of 1 to maxLength characters', () => {
    expect(decisionBody([text], { text: '  Hi  ' })).toEqual({ body: { text: 'Hi' } });
    expect(decisionBody([text], { text: '   ' })).toEqual({ wrong: ['text'] });
    expect(decisionBody([text], { text: 'x'.repeat(11) })).toEqual({ wrong: ['text'] });
  });

  it('sends the text, and names the error from the scope it was given', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'fleet.courier.not-active' },
    });
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <NoticeProvider>
          <DecisionButton
            path={PATH}
            csrfToken="csrf-1"
            errorScope="courier-profile"
            fields={[text]}
            copy={{ button: 'Write…', title: 'Write', body: 'Body', action: 'Send', done: 'Sent.' }}
          />
        </NoticeProvider>
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Write…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith('POST', PATH, { text: 'Hello' }, 'csrf-1');
    expect(
      await screen.findByText('Only active couriers can be messaged or taken offline.'),
    ).toBeTruthy();
  });
});
