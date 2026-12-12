import { nextId, T0 } from '../../../../test/support/fleet-markets';
import { messageText, newCourierMessage, requireMessageable } from './courier-message';
import type { CourierState } from './courier-state';

const code = (code: string) => expect.objectContaining({ code }) as Error;

describe('a message to a courier', () => {
  it('is trimmed and kept as it is otherwise', () => {
    expect(messageText('  Please call in  ')).toBe('Please call in');
    expect(messageText('Café – 5 min')).toBe('Café – 5 min');
  });

  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['over 500 characters', 'a'.repeat(501)],
    ['a newline', 'one\ntwo'],
    ['a tab', 'one\ttwo'],
    ['a NUL', 'one\u0000two'],
    ['a C1 control', 'one\u0085two'],
    ['a zero-width space', 'one\u200btwo'],
    ['a right-to-left override', 'call \u202e0412'],
    ['a bidirectional isolate', 'one\u2066two\u2069'],
    ['a line separator', 'one\u2028two'],
    ['a paragraph separator', 'one\u2029two'],
  ])('refuses %s', (_name, text) => {
    expect(() => messageText(text)).toThrow(code('fleet.message.text-invalid'));
  });

  it('counts characters, not bytes: 500 emoji is allowed, 501 is not', () => {
    expect(messageText('😀'.repeat(500))).toHaveLength(1000);
    expect(() => messageText('😀'.repeat(501))).toThrow(code('fleet.message.text-invalid'));
  });

  it('is built with its sender and time', () => {
    const message = newCourierMessage({
      id: nextId<'CourierMessage'>(),
      courierId: nextId<'Courier'>(),
      text: ' hi ',
      sentBy: 'admin-1',
      sentAt: T0,
    });
    expect(message).toMatchObject({ text: 'hi', sentBy: 'admin-1', sentAt: T0 });
  });

  it.each([
    ['applicant', false],
    ['active', true],
    ['suspended', true],
    ['offboarded', false],
  ])('a %s courier may be messaged: %s', (status, allowed) => {
    const act = () => requireMessageable({ status } as CourierState);
    if (allowed) expect(act).not.toThrow();
    else expect(act).toThrow(code('fleet.courier.not-active'));
  });
});
