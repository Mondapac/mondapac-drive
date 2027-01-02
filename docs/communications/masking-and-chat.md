# Number masking and chat (handoff 90)

Module `apps/api/src/modules/communications`. Wire contract: `contracts/http.ts`.

## Behaviour

- A masking session per delivery follows the delivery (events `delivery.status-changed` and
  `delivery.cancelled`), stays open `masking.sessionMinutesAfterEnd` minutes after it ends, and
  takes a pool number that no other open session of the same recipient uses.
- Courier call: a 6-digit single-use code (stored hashed, `callCodeSeconds`). The courier rings
  the pool number and types it; the provider then dials the recipient from the pool number.
- Recipient ringing back: the Market's `tracking.recipientSupportPhone` or a spoken message
  (`recipientCallback`), and a relay request for a dispatcher.
- Calls are relayed (never the number) when masking is off, the provider is not configured, no
  pool number is free, or the number is not E.164 within the Market's SMS calling codes and
  `masking.dialablePrefixes` (premium ranges stay out). Pool numbers must be within those codes.
- Code guessing: after `masking.wrongCodesPerMinute` wrong codes on a pool number in a minute,
  that number hangs up without asking (`communications.code-guessing` warning). Sessions are
  spread over the pool. Callbacks per recipient are limited by `chat.messagesPer10Minutes`;
  repeated webhooks (CallSid, MessageSid) change nothing.
- Chat: blocked words starred; with `redactContactDetails`, long numbers, emails and links are
  hidden. Dispatcher messages are not filtered.
- The recipient's number is never stored (a keyed hash only), never returned and never logged.
- Transcripts are role-gated and audited; records are purged after `transcriptRetentionDays`.

## Operating it

1. Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `COMMUNICATIONS_WEBHOOK_BASE_URL`.
2. Buy numbers and enter them in Settings > Communications (pool numbers).
3. On each number set the voice webhook to `<base>/communications/<MARKET>/twilio/voice` and the
   messaging webhook to `<base>/communications/<MARKET>/twilio/sms` (both POST).
4. In the Twilio account itself, restrict voice and SMS geographic permissions to the Markets
   served and set a spend alert: the dialable prefixes do not replace the account's own limits.
5. `COMMUNICATIONS_WEBHOOK_BASE_URL` is an origin only (no path).
6. Watch for the `communications.relay-*` and `communications.provider-unavailable` log warnings.

## Changed elsewhere

The courier's delivery view no longer carries the pickup's or drop-off's `contactPhone`.
`delivery/contracts/delivery-contacts.contract.ts` is an ungated read of the recipient number,
importable by communications only (dependency rule `delivery-contacts-are-for-communications`).
