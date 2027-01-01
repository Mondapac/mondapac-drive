import { CODE_DIGITS } from '../domain/call';
import type { VoiceReply } from '../application/use-cases/webhooks.use-case';

// TwiML of a voice reply. Spoken texts are short fixed prompts of the phone line itself.

const escape = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!,
  );

const document = (inner: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;

export const EMPTY_TWIML = document('');

/** `base` is the webhook path of the Market: `/communications/<MARKET>/twilio`. */
export function twimlOf(reply: VoiceReply, base: string): string {
  switch (reply.kind) {
    case 'gather':
      return document(
        `<Gather numDigits="${CODE_DIGITS}" timeout="10" method="POST" ` +
          `action="${escape(`${base}/voice/code?try=${reply.attempt}`)}">` +
          `<Say>Enter your call code.</Say></Gather><Hangup/>`,
      );
    case 'dial':
      return document(
        `<Dial callerId="${escape(reply.callerId)}" timeout="30" timeLimit="900" method="POST" ` +
          `action="${escape(`${base}/voice/status?call=${reply.callId}`)}">` +
          `<Number>${escape(reply.number)}</Number></Dial>`,
      );
    case 'callback-message':
      return document(
        '<Say>Your courier cannot take calls on this number. A dispatcher will contact you.</Say>' +
          '<Hangup/>',
      );
    case 'hangup':
      return document('<Hangup/>');
  }
}
