import { Logger } from '@nestjs/common';
import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CHAT_USE } from '../../contracts/permissions';
import type { Call } from '../../domain/call';
import { quickRepliesFor, type Message } from '../../domain/chat';
import { CommunicationsDomainError } from '../../domain/errors';
import {
  compose,
  conversationOf,
  maskingRuns,
  newMessage,
  report,
  requestRelay,
  syncSession,
  withinPostLimit,
  type Conversation,
  type PostInput,
} from '../conversation';
import type { CommunicationsDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  CHAT_CLOSED,
  DELIVERY_NOT_FOUND,
  isId,
  MESSAGE_NOT_FOUND,
  refusingBrokenRules,
  type CommunicationsFailure,
} from '../failure';

// The courier's side of a delivery's conversation: only the courier the delivery is assigned to
// now, taken from the session, never from a path or a body.

type Outcome<T> = Promise<Result<T, CommunicationsFailure>>;

const RULE = { kind: 'permissions', allOf: [CHAT_USE.key] } as const;

function courierOf(context: CallContext): string | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'courier' ? actor.accountId : null;
}

async function assigned(
  deps: CommunicationsDependencies,
  context: CallContext,
  courierId: string,
  deliveryId: unknown,
): Promise<Conversation | undefined> {
  if (!isId(deliveryId)) return undefined;
  const found = await conversationOf(deps, context.market, deliveryId);
  return found?.contact.courierId === courierId ? found : undefined;
}

export interface CourierViewInput {
  readonly deliveryId: unknown;
  readonly language?: string | undefined;
}

export interface CourierConversationView {
  readonly deliveryId: string;
  readonly calling: 'masked' | 'relay' | 'off';
  readonly open: boolean;
  readonly recipient: { readonly enabled: boolean; readonly messages: readonly Message[] };
  readonly dispatch: { readonly enabled: boolean; readonly messages: readonly Message[] };
  readonly quickReplies: readonly string[];
  readonly maxLength: number;
}

export class ViewCourierConversation extends UseCase<
  CourierViewInput,
  CourierConversationView,
  CommunicationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.view-courier-conversation',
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
    input: CourierViewInput,
  ): Outcome<CourierConversationView> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { deps } = this;
    const found = await assigned(deps, context, courierId, input.deliveryId);
    if (found === undefined) return err(DELIVERY_NOT_FOUND);
    const { market } = context;
    return deps.unitOfWork.run<CourierConversationView, CommunicationsFailure>(
      market,
      async () => {
        const { settings, open } = found;
        const session = await deps.repository.findSession(market, found.deliveryId);
        const mine = (await deps.repository.messagesOf(market, found.deliveryId)).filter(
          (message) => message.courierId === courierId,
        );
        const masked =
          maskingRuns(deps, settings) &&
          found.recipientNumber !== null &&
          (session === null
            ? settings.masking.poolNumbers.length > 0
            : session.poolNumber !== null || settings.masking.poolNumbers.length > 0);
        const side = (channel: Message['channel'], enabled: boolean) => ({
          enabled,
          messages: enabled ? mine.filter((message) => message.channel === channel) : [],
        });
        return ok({
          deliveryId: found.deliveryId,
          calling: !open ? 'off' : masked ? 'masked' : 'relay',
          open,
          recipient: side('recipient', settings.chat.recipientEnabled),
          dispatch: side('dispatch', settings.chat.dispatcherEnabled),
          quickReplies: quickRepliesFor(
            settings.chat.quickReplies.courier,
            input.language,
            settings.defaultLocale,
          ),
          maxLength: settings.chat.maxLength,
        });
      },
      { readOnly: true },
    );
  }
}

export interface CourierPostInput extends PostInput {
  readonly deliveryId: unknown;
  readonly channel?: unknown;
}

export class PostCourierMessage extends UseCase<CourierPostInput, Message, CommunicationsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.post-courier-message',
    rule: RULE,
  };
  readonly #logger = new Logger('Communications');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: CourierPostInput): Outcome<Message> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { deps } = this;
    const { market } = context;
    return withinPostLimit(deps, context, courierId, () =>
      refusingBrokenRules(async () => {
        const { channel } = input;
        if (channel !== 'recipient' && channel !== 'dispatch') {
          throw new CommunicationsDomainError(
            'validation.failed',
            'channel must be recipient or dispatch',
          );
        }
        const found = await assigned(deps, context, courierId, input.deliveryId);
        if (found === undefined) return err(DELIVERY_NOT_FOUND);
        const { chat } = found.settings;
        const enabled = channel === 'recipient' ? chat.recipientEnabled : chat.dispatcherEnabled;
        if (!found.open || !enabled) return err(CHAT_CLOSED);
        const composed = compose(found.settings, 'courier', input);
        const stored = await deps.unitOfWork.run<
          { message: Message; from: string | null },
          CommunicationsFailure
        >(market, async () => {
          const session = await syncSession(deps, market, found);
          const message = newMessage(deps, {
            ...composed,
            deliveryId: found.deliveryId,
            courierId,
            channel,
            author: 'courier',
            via: 'app',
          });
          await deps.repository.addMessage(market, message);
          return ok({ message, from: session?.poolNumber ?? null });
        });
        if (!stored.ok) return stored;
        const { message, from } = stored.value;
        const { settings, recipientNumber } = found;
        if (
          channel === 'recipient' &&
          settings.masking.smsRelay &&
          maskingRuns(deps, settings) &&
          from !== null &&
          recipientNumber !== null &&
          !(await deps.voice.sendSms(from, recipientNumber, message.body))
        ) {
          this.#logger.warn({
            msg: 'communications.provider-unavailable',
            marketId: market.marketId,
            deliveryId: found.deliveryId,
            correlationId: context.correlationId,
          });
          await deps.unitOfWork.run(market, async () =>
            ok(await requestRelay(deps, market, found.deliveryId, 'provider-unavailable')),
          );
        }
        return ok(message);
      }),
    );
  }
}

export type CallAnswerView =
  | {
      readonly mode: 'masked';
      readonly dial: string;
      readonly code: string;
      readonly expiresAt: string;
    }
  | { readonly mode: 'relay'; readonly relayId: string };

/** The courier asks to call the recipient: a one-time code for the pool number, or a relay. */
export class RequestCall extends UseCase<
  { readonly deliveryId: unknown },
  CallAnswerView,
  CommunicationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.request-call',
    rule: RULE,
  };
  readonly #logger = new Logger('Communications');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly deliveryId: unknown },
  ): Outcome<CallAnswerView> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { deps } = this;
    const { market } = context;
    return withinPostLimit(deps, context, courierId, async () => {
      const found = await assigned(deps, context, courierId, input.deliveryId);
      if (found === undefined) return err(DELIVERY_NOT_FOUND);
      if (!found.open) return err(CHAT_CLOSED);
      return deps.unitOfWork.run<CallAnswerView, CommunicationsFailure>(market, async () => {
        const session = await syncSession(deps, market, found);
        const number = session?.poolNumber ?? null;
        if (number === null) {
          const reason = found.settings.masking.enabled ? 'provider-unavailable' : 'masking-off';
          const relay = await requestRelay(deps, market, found.deliveryId, reason);
          this.#logger.warn({
            msg: `communications.relay-${reason}`,
            marketId: market.marketId,
            deliveryId: found.deliveryId,
            relayId: relay.id,
            correlationId: context.correlationId,
          });
          return ok({ mode: 'relay', relayId: relay.id });
        }
        let code = deps.secrets.newCode();
        let codeHash = deps.secrets.codeHash(market.marketId, code);
        // A code must name one call on its number: draw again while a live one holds it.
        for (let tries = 0; tries < 5; tries += 1) {
          if ((await deps.repository.findByCode(market, codeHash, number)) === null) break;
          code = deps.secrets.newCode();
          codeHash = deps.secrets.codeHash(market.marketId, code);
        }
        const now = deps.clock.now();
        const expiresAt = now.add({ seconds: found.settings.masking.callCodeSeconds });
        const call: Call = {
          id: deps.ids.next<'Call'>(),
          deliveryId: found.deliveryId,
          courierId,
          direction: 'courier-to-recipient',
          status: 'requested',
          requestedAt: now,
          endedAt: null,
          durationSeconds: null,
          poolNumber: number,
          codeHash,
          codeExpiresAt: expiresAt,
          codeUsedAt: null,
          providerCallId: null,
        };
        await deps.repository.addCall(market, call);
        return ok({ mode: 'masked', dial: number, code, expiresAt: expiresAt.toString() });
      });
    });
  }
}

export class ReportCourierMessage extends UseCase<
  { readonly messageId: unknown; readonly reason: unknown },
  { readonly reportId: string },
  CommunicationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.report-courier-message',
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
    input: { readonly messageId: unknown; readonly reason: unknown },
  ): Outcome<{ readonly reportId: string }> {
    const courierId = courierOf(context);
    if (courierId === null) return err(ACCESS_DENIED);
    const { deps } = this;
    const { market } = context;
    return withinPostLimit(deps, context, courierId, () =>
      refusingBrokenRules(async () => {
        const id = input.messageId;
        if (!isId(id)) return err(MESSAGE_NOT_FOUND);
        const read = await deps.unitOfWork.run(
          market,
          async () => ok(await deps.repository.findMessage(market, id)),
          { readOnly: true },
        );
        const message = read.ok ? read.value : null;
        // Only the courier's own conversation of a delivery still assigned to them.
        if (message === null || message.courierId !== courierId) return err(MESSAGE_NOT_FOUND);
        const found = await assigned(deps, context, courierId, message.deliveryId);
        if (found === undefined) return err(MESSAGE_NOT_FOUND);
        return deps.unitOfWork.run<{ reportId: string }, CommunicationsFailure>(market, () =>
          report(deps, market, message, 'courier', input.reason),
        );
      }),
    );
  }
}
