import { acceptedAnswer, replyDraftInput, replyDraftSystem } from './copilot';

describe('the support copilot', () => {
  it('sends the audience, the language and the timeline only', () => {
    expect(JSON.parse(replyDraftInput('recipient', 'fa', '{"status":"BOOKED"}'))).toEqual({
      audience: 'recipient',
      language: 'fa',
      timeline: { status: 'BOOKED' },
    });
    expect(replyDraftSystem('merchant', 'fa', 500)).toContain('Persian (language tag fa)');
  });

  it('accepts plain text, Persian joiners included', () => {
    expect(acceptedAnswer(' Hi [name],\r\nsorry. ', 50)).toBe('Hi [name],\nsorry.');
    expect(acceptedAnswer('می\u200Cشود', 50)).toBe('می\u200Cشود');
  });

  it.each([
    'Go to x.com today',
    'See mondapac-refunds.com.au',
    'See x\u200C.com',
    'Call 0412 345 678',
    'Call +61 (04) 1234-5678',
    'Call \u06F0\u06F9\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6',
  ])('refuses the address or number in %j', (text) => {
    expect(acceptedAnswer(text, 200)).toBeNull();
  });

  it.each(['It took 45 minutes, e.g. 12 at pickup.', 'Order [order number]. Thanks, [name].'])(
    'keeps %j',
    (text) => {
      expect(acceptedAnswer(text, 200)).toBe(text);
    },
  );

  it.each(['', 'see https://x.test', 'www.x.test', 'a\u0007b', 'a\u202Eb', 'x'.repeat(201)])(
    'refuses %j',
    (text) => {
      expect(acceptedAnswer(text, 200)).toBeNull();
    },
  );
});
