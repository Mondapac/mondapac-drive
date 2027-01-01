import { callAnswer, conversation, type ChatMessage } from '../src/chat/chat-schemas';
import {
  activeChannel,
  CHAT_POLL_MS,
  pollInterval,
  telUrl,
  textMessage,
  withSent,
} from '../src/chat/chat-state';

const message: ChatMessage = {
  id: 'm-1',
  channel: 'dispatch',
  author: 'courier',
  body: 'Hello',
  quickReply: false,
  filtered: false,
  via: 'app',
  createdAt: '2026-10-24T09:00:00Z',
  mine: true,
};
const base = conversation.parse({
  deliveryId: 'd-1',
  calling: 'masked',
  open: true,
  recipient: { enabled: true, messages: [] },
  dispatch: { enabled: true, messages: [] },
  quickReplies: [{ index: 0, text: 'On my way' }],
  maxLength: 10,
});

it('builds a tel URL that pauses, sends the code and an encoded #', () => {
  expect(telUrl('+000000000', '4321')).toBe('tel:+000000000,,4321%23');
});

it('refuses a dial string or code that could change the URL', () => {
  const masked = { mode: 'masked', dial: '+000000000', code: '4321', expiresAt: message.createdAt };
  expect(callAnswer.safeParse(masked).success).toBe(true);
  expect(callAnswer.safeParse({ ...masked, dial: '+00,123' }).success).toBe(false);
  expect(callAnswer.safeParse({ ...masked, code: '43#21' }).success).toBe(false);
  expect(callAnswer.safeParse({ mode: 'relay', relayId: 'r-1' }).success).toBe(true);
});

it('refuses a message from an unknown channel', () => {
  const bad = { ...base, dispatch: { enabled: true, messages: [{ ...message, channel: 'x' }] } };
  expect(conversation.safeParse(bad).success).toBe(false);
});

it('polls only while the chat is open', () => {
  expect(pollInterval(undefined)).toBe(CHAT_POLL_MS);
  expect(pollInterval(base)).toBe(CHAT_POLL_MS);
  expect(pollInterval({ ...base, open: false })).toBe(false);
});

it('keeps to an enabled tab', () => {
  const off = { enabled: false, messages: [] };
  expect(activeChannel(base, null)).toBe('recipient');
  expect(activeChannel(base, 'dispatch')).toBe('dispatch');
  expect(activeChannel({ ...base, recipient: off }, 'recipient')).toBe('dispatch');
  expect(activeChannel({ ...base, recipient: off, dispatch: off }, null)).toBeNull();
});

it('sends trimmed text within the length of the settings', () => {
  expect(textMessage('dispatch', '  hi  ', 10)).toEqual({ channel: 'dispatch', body: 'hi' });
  expect(textMessage('dispatch', '   ', 10)).toBeNull();
  expect(textMessage('dispatch', 'x'.repeat(11), 10)).toBeNull();
});

it('adds a sent message once', () => {
  const once = withSent(base, message);
  expect(once.dispatch.messages).toEqual([message]);
  expect(withSent(once, message)).toBe(once);
});
