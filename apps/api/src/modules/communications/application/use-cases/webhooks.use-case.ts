import { Logger } from '@nestjs/common';
import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { codeUsable, CODE_DIGITS, MAX_CODE_TRIES, outcomeOf, type Call } from '../../domain/call';
import { filterText } from '../../domain/filter';
import { e164, isOpen, type Session } from '../../domain/session';
import { cleanInbound } from '../../domain/text';
import { conversationOf, newMessage, requestRelay, withinPostLimit } from '../conversation';
import type { CommunicationsDependencies } from '../dependencies';
import { isId, SIGNATURE_INVALID, type CommunicationsFailure } from '../failure';

// The provider's webhooks. No caller identity: the signature over the public URL and the form
// fields is the authentication (rule `anonymous`). Numbers in the fields are hashed or dialled,
// never stored or logged.

export interface WebhookInput {
  /** The request's path and query as received, for the signature. */
  readonly pathAndQuery: string;
  readonly params: Readonly<Record<string, string>>;
  readonly signature: string | undefined;
}

/** What the provider is told to do with a call; presentation writes it as TwiML. */
export type VoiceReply =
  | { readonly kind: 'gather'; readonly attempt: number }
  | {
      readonly kind: 'dial';
      readonly number: string;
      readonly callerId: string;
      readonly callId: string;
    }
  | { readonly kind: 'callback-message' }
  | { readonly kind: 'hangup' };

type Outcome<T> = Promise<Result<T, CommunicationsFailure>>;

const RULE = { kind: 'anonymous' } as const;

/** Wrong codes one caller may try across calls in the limiter's window. */
const CODE_TRIES_PER_CALLER = 30;

/** The open session on this pool number whose recipient is the caller, if any. */
async function sessionOfCaller(
  deps: CommunicationsDependencies,
  context: CallContext,
  from: string,
  to: string,
): Promise<Session | undefined> {
  const number = e164(from);
  if (number === null) return undefined;
  const { market } = context;
  const hash = deps.secrets.phoneHash(market.marketId, number);
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.repository.openSessionsOf(market, hash, deps.clock.now())),
    { readOnly: true },
  );
  return read.ok ? read.value.find((session) => session.poolNumber === to) : undefined;
}

export class AnswerVoiceCall extends UseCase<WebhookInput, VoiceReply, CommunicationsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.answer-voice-call',
    rule: RULE,
  };
  readonly #logger = new Logger('Communications');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: WebhookInput): Outcome<VoiceReply> {
    const { deps } = this;
    if (!deps.webhooks.verify(input.pathAndQuery, input.params, input.signature)) {
      return err(SIGNATURE_INVALID);
    }
    const { market } = context;
    const { From: from = '', To: to = '' } = input.params;
    const session = await sessionOfCaller(deps, context, from, to);
    if (session === undefined) return ok({ kind: 'gather', attempt: 1 });

    // The recipient is ringing back: the dispatcher line or a message, and a relay request.
    const settings = deps.settings.get(market.marketId);
    const forward = settings.masking.recipientCallback === 'dispatcher';
    const now = deps.clock.now();
    const call: Call = {
      id: deps.ids.next<'Call'>(),
      deliveryId: session.deliveryId,
      courierId: session.courierId,
      direction: 'recipient-callback',
      status: 'forwarded',
      requestedAt: now,
      endedAt: forward ? null : now,
      durationSeconds: null,
      poolNumber: to,
      codeHash: null,
      codeExpiresAt: null,
      codeUsedAt: null,
    };
    const stored = await deps.unitOfWork.run(market, async () => {
      await deps.repository.addCall(market, call);
      return ok(await requestRelay(deps, market, session.deliveryId, 'callback-forwarded'));
    });
    if (!stored.ok) return stored;
    this.#logger.warn({
      msg: 'communications.relay-callback-forwarded',
      marketId: market.marketId,
      deliveryId: session.deliveryId,
      relayId: stored.value.id,
      correlationId: context.correlationId,
    });
    return ok(
      forward
        ? { kind: 'dial', number: settings.supportPhone, callerId: to, callId: call.id }
        : { kind: 'callback-message' },
    );
  }
}

/** The courier typed a code: connect the recipient, once, from the pool number. */
export class EnterCallCode extends UseCase<
  WebhookInput & { readonly attempt: number },
  VoiceReply,
  CommunicationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.enter-call-code',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: WebhookInput & { readonly attempt: number },
  ): Outcome<VoiceReply> {
    const { deps } = this;
    if (!deps.webhooks.verify(input.pathAndQuery, input.params, input.signature)) {
      return err(SIGNATURE_INVALID);
    }
    const { market } = context;
    const { From: from = '', To: to = '', Digits: digits = '' } = input.params;
    const again: VoiceReply =
      input.attempt < MAX_CODE_TRIES
        ? { kind: 'gather', attempt: input.attempt + 1 }
        : { kind: 'hangup' };
    const callerKey = `code:${market.marketId}:${deps.secrets.phoneHash(market.marketId, from)}`;
    const counted = await deps.limiter.count(callerKey);
    if (counted.count > CODE_TRIES_PER_CALLER) return ok({ kind: 'hangup' });
    if (!new RegExp(`^[0-9]{${CODE_DIGITS}}$`).test(digits)) return ok(again);

    const codeHash = deps.secrets.codeHash(market.marketId, digits);
    const used = await deps.unitOfWork.run<Call | null, CommunicationsFailure>(market, async () => {
      const call = await deps.repository.findByCode(market, codeHash, to);
      const now = deps.clock.now();
      if (call === null || !codeUsable(call, to, now)) return ok(null);
      return ok((await deps.repository.useCode(market, call.id, now)) ? call : null);
    });
    if (!used.ok) return used;
    const call = used.value;
    if (call === null) return ok(again);

    // Still the same courier's delivery, and still open, at the moment of connecting.
    const found = await conversationOf(deps, market, call.deliveryId);
    const connects =
      found !== undefined &&
      found.open &&
      found.contact.courierId === call.courierId &&
      found.recipientNumber !== null;
    await deps.unitOfWork.run(market, async () =>
      ok(
        await deps.repository.setCallOutcome(market, call.id, {
          status: connects ? 'connected' : 'failed',
          endedAt: connects ? null : deps.clock.now(),
          durationSeconds: null,
        }),
      ),
    );
    return ok(
      connects
        ? { kind: 'dial', number: found.recipientNumber, callerId: to, callId: call.id }
        : { kind: 'hangup' },
    );
  }
}

export class RecordCallStatus extends UseCase<
  WebhookInput & { readonly callId: string },
  VoiceReply,
  CommunicationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.record-call-status',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: WebhookInput & { readonly callId: string },
  ): Outcome<VoiceReply> {
    const { deps } = this;
    if (!deps.webhooks.verify(input.pathAndQuery, input.params, input.signature)) {
      return err(SIGNATURE_INVALID);
    }
    const { market } = context;
    if (!isId(input.callId)) return ok({ kind: 'hangup' });
    const duration = Number(input.params.DialCallDuration);
    await deps.unitOfWork.run(market, async () => {
      const call = await deps.repository.findCall(market, input.callId);
      if (call !== null && (call.status === 'connected' || call.status === 'forwarded')) {
        await deps.repository.setCallOutcome(market, call.id, {
          status:
            call.status === 'forwarded'
              ? 'forwarded'
              : outcomeOf(input.params.DialCallStatus ?? ''),
          endedAt: deps.clock.now(),
          durationSeconds: Number.isInteger(duration) && duration >= 0 ? duration : null,
        });
      }
      return ok(true);
    });
    return ok({ kind: 'hangup' });
  }
}

/** A recipient answered by SMS to the pool number. An unknown sender is ignored. */
export class ReceiveInboundSms extends UseCase<WebhookInput, boolean, CommunicationsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.receive-inbound-sms',
    rule: RULE,
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: WebhookInput): Outcome<boolean> {
    const { deps } = this;
    if (!deps.webhooks.verify(input.pathAndQuery, input.params, input.signature)) {
      return err(SIGNATURE_INVALID);
    }
    const { market } = context;
    const { From: from = '', To: to = '', Body: body = '', MessageSid: sid = '' } = input.params;
    const session = await sessionOfCaller(deps, context, from, to);
    if (session === undefined || !/^[A-Za-z0-9]{1,64}$/.test(sid)) return ok(false);
    const settings = deps.settings.get(market.marketId);
    const text = cleanInbound(body, settings.chat.maxLength);
    if (!settings.chat.recipientEnabled || text === '') return ok(false);
    const stored = await withinPostLimit(deps, context, `sms:${session.recipientHash}`, () => {
      const filtered = filterText(text, settings.chat);
      return deps.unitOfWork.run<boolean, CommunicationsFailure>(market, async () => {
        const current = await deps.repository.findSession(market, session.deliveryId);
        if (current === null || !isOpen(current.closesAt, deps.clock.now())) return ok(false);
        if (await deps.repository.hasProviderMessage(market, sid)) return ok(false);
        await deps.repository.addMessage(
          market,
          newMessage(deps, {
            deliveryId: session.deliveryId,
            courierId: current.courierId,
            channel: 'recipient',
            author: 'recipient',
            via: 'sms',
            body: filtered.text,
            filtered: filtered.filtered,
            quickReply: false,
            providerMessageId: sid,
          }),
        );
        return ok(true);
      });
    });
    // A flood is dropped, not answered with an error the provider would retry.
    return stored.ok || stored.error.code !== 'request.throttled' ? stored : ok(false);
  }
}
