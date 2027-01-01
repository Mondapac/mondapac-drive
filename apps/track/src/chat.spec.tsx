// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatClient } from './chat-client.ts';
import { readChat, readOutgoing, readReason, type Chat } from './chat-model.ts';
import { ChatPanel, POLL_MS } from './chat.tsx';
import { en } from './i18n/en.ts';
import { TEST_MARKETS } from './test-markets.ts';

const courier = {
  id: 'm1',
  author: 'courier' as const,
  body: '<img src=x> outside',
  createdAt: '2026-12-06T01:00:00.000Z',
  mine: false,
};
const chat: Chat = {
  enabled: true,
  open: true,
  messages: [courier],
  quickReplies: [{ index: 0, text: "I'm coming" }],
  maxLength: 120,
};

function fakeClient(value: Chat = chat) {
  return {
    load: vi.fn<ChatClient['load']>(() => Promise.resolve({ kind: 'ok', value })),
    send: vi.fn<ChatClient['send']>(() =>
      Promise.resolve({
        kind: 'ok',
        value: { ...courier, id: 'm2', author: 'recipient', body: 'On my way', mine: true },
      }),
    ),
    report: vi.fn<ChatClient['report']>(() => Promise.resolve({ kind: 'ok', value: true })),
  };
}

const flush = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('chat parsing', () => {
  it('keeps only known fields and refuses what is not a chat', () => {
    const raw = { ...chat, messages: [{ ...courier, phone: 'x' }, { id: 1 }] };
    expect(readChat(raw)).toEqual(chat);
    expect(readChat({ enabled: 'yes' })).toBeUndefined();
    expect(readOutgoing({ body: 'a', quickReply: 1 })).toBeUndefined();
    expect(readOutgoing({ quickReply: -1 })).toBeUndefined();
    expect(readReason({ reason: 'a'.repeat(201) })).toBeUndefined();
  });
});

describe.each(TEST_MARKETS)('the chat panel in market $code', ({ locale, timeZone }) => {
  const show = async (client: ChatClient, ended = false) => {
    const view = render(
      <ChatPanel
        token={'A'.repeat(43)}
        messages={en}
        locale={locale}
        timeZone={timeZone}
        ended={ended}
        client={client}
      />,
    );
    await flush();
    return view;
  };

  it('shows nothing while the chat is off', async () => {
    const view = await show(fakeClient({ ...chat, enabled: false }));
    expect(view.container.innerHTML).toBe('');
  });

  it('shows messages as text and sends text and quick replies', async () => {
    const client = fakeClient();
    await show(client);
    expect(screen.getByRole('log').textContent).toContain('<img src=x> outside');
    expect(document.querySelector('img')).toBeNull();
    const box = screen.getByRole('textbox', { name: en.chat.input });
    expect(box.getAttribute('maxlength')).toBe('120');
    fireEvent.change(box, { target: { value: ' On my way ' } });
    fireEvent.click(screen.getByRole('button', { name: en.chat.send }));
    await flush();
    expect(client.send).toHaveBeenCalledWith({ body: 'On my way' });
    expect(screen.getByRole('log').textContent).toContain('On my way');
    expect((box as HTMLTextAreaElement).value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: "I'm coming" }));
    await flush();
    expect(client.send).toHaveBeenLastCalledWith({ quickReply: 0 });
  });

  it('asks to wait after a throttle and keeps the draft', async () => {
    const client = fakeClient();
    client.send.mockResolvedValue({ kind: 'throttled', seconds: 30 });
    await show(client);
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: 'hello' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('Wait 30 seconds');
    expect((box as HTMLTextAreaElement).value).toBe('hello');
  });

  it('reports a courier message with a reason', async () => {
    const client = fakeClient();
    await show(client);
    fireEvent.click(screen.getByRole('button', { name: /Report the message/ }));
    fireEvent.change(screen.getByRole('textbox', { name: en.chat.reason }), {
      target: { value: 'rude' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.chat.sendReport }));
    await flush();
    expect(client.report).toHaveBeenCalledWith('m1', 'rude');
    expect(screen.getByText(en.chat.reported)).toBeTruthy();
  });

  it('closed: says so, offers no input, and stops polling once the delivery ended', async () => {
    const client = fakeClient({ ...chat, open: false });
    await show(client, true);
    expect(screen.getByText(en.chat.closed)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    await flush(POLL_MS * 3);
    expect(client.load).toHaveBeenCalledTimes(1);
  });

  it('polls every 10 s only while the page is visible', async () => {
    const client = fakeClient();
    await show(client);
    await flush(POLL_MS);
    expect(client.load).toHaveBeenCalledTimes(2);
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await flush(POLL_MS * 3);
    expect(client.load).toHaveBeenCalledTimes(2);
    hidden.mockRestore();
  });
});
