// The browser's calls to this page's own chat relay (package 90).
import { readChat, readMessage, type Chat, type Message, type Outgoing } from './chat-model.ts';

export type Failure =
  | { readonly kind: 'throttled'; readonly seconds: number }
  | { readonly kind: 'closed' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'error' };

export type Result<T> = { readonly kind: 'ok'; readonly value: T } | Failure;

export interface ChatClient {
  load(): Promise<Result<Chat>>;
  send(message: Outgoing): Promise<Result<Message>>;
  report(messageId: string, reason: string): Promise<Result<true>>;
}

export function chatClient(token: string, fetchImpl?: typeof fetch): ChatClient {
  const base = `/t/${token}/chat`;
  async function call<T>(
    url: string,
    read: (raw: unknown) => T | undefined,
    body?: unknown,
  ): Promise<Result<T>> {
    try {
      const response = await (fetchImpl ?? fetch)(url, {
        method: body === undefined ? 'GET' : 'POST',
        ...(body === undefined
          ? {}
          : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
        cache: 'no-store',
        credentials: 'omit',
        // The page sends no referrer; to its own origin a write must still carry `Origin`.
        referrerPolicy: 'same-origin',
      });
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after'));
        return { kind: 'throttled', seconds: seconds > 0 ? seconds : 60 };
      }
      if (response.status === 409) return { kind: 'closed' };
      if (response.status === 404) return { kind: 'unavailable' };
      if (!response.ok) return { kind: 'error' };
      const value = read(await response.json());
      return value === undefined ? { kind: 'error' } : { kind: 'ok', value };
    } catch {
      return { kind: 'error' };
    }
  }
  return {
    load: () => call(base, readChat),
    send: (message) => call(base, readMessage, message),
    report: (messageId, reason) =>
      call(`${base}/${encodeURIComponent(messageId)}/reports`, () => true as const, { reason }),
  };
}
