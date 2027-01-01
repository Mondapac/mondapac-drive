import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { quickRepliesFor, type Message } from '../../domain/chat';
import {
  compose,
  conversationOf,
  newMessage,
  report,
  syncSession,
  withinPostLimit,
  type Conversation,
  type PostInput,
} from '../conversation';
import type { CommunicationsDependencies } from '../dependencies';
import {
  CHAT_CLOSED,
  isId,
  LINK_UNAVAILABLE,
  MESSAGE_NOT_FOUND,
  refusingBrokenRules,
  type CommunicationsFailure,
} from '../failure';

// The recipient's side, on the tracking page: no login, the tracking-link token is the
// credential. An unknown and an expired link get one answer. Recipient channel only.

type Outcome<T> = Promise<Result<T, CommunicationsFailure>>;

const RULE = { kind: 'anonymous' } as const;

async function linked(
  deps: CommunicationsDependencies,
  context: CallContext,
  token: string,
): Promise<Conversation | undefined> {
  const deliveryId = await deps.links.resolve(context, token);
  return deliveryId === undefined ? undefined : conversationOf(deps, context.market, deliveryId);
}

const enabledFor = (found: Conversation): boolean =>
  found.settings.chat.recipientEnabled && found.contact.courierId !== null;

export interface RecipientChatView {
  readonly enabled: boolean;
  readonly open: boolean;
  readonly messages: readonly Message[];
  readonly quickReplies: readonly string[];
  readonly maxLength: number;
}

export class ViewRecipientChat extends UseCase<
  { readonly token: string; readonly language?: string | undefined },
  RecipientChatView,
  CommunicationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.view-recipient-chat',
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
    input: { readonly token: string; readonly language?: string | undefined },
  ): Outcome<RecipientChatView> {
    const { deps } = this;
    const { market } = context;
    const found = await linked(deps, context, input.token);
    if (found === undefined) return err(LINK_UNAVAILABLE);
    const enabled = enabledFor(found);
    return deps.unitOfWork.run<RecipientChatView, CommunicationsFailure>(
      market,
      async () => {
        const messages = enabled
          ? (await deps.repository.messagesOf(market, found.deliveryId)).filter(
              (message) => message.channel === 'recipient',
            )
          : [];
        return ok({
          enabled,
          open: enabled && found.open,
          messages,
          quickReplies: quickRepliesFor(
            found.settings.chat.quickReplies.recipient,
            input.language,
            found.settings.defaultLocale,
          ),
          maxLength: found.settings.chat.maxLength,
        });
      },
      { readOnly: true },
    );
  }
}

export class PostRecipientMessage extends UseCase<
  PostInput & { readonly token: string },
  Message,
  CommunicationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.post-recipient-message',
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
    input: PostInput & { readonly token: string },
  ): Outcome<Message> {
    const { deps } = this;
    const { market } = context;
    const found = await linked(deps, context, input.token);
    if (found === undefined) return err(LINK_UNAVAILABLE);
    return withinPostLimit(deps, context, `link:${input.token}`, () =>
      refusingBrokenRules(async () => {
        if (!enabledFor(found) || !found.open) return err(CHAT_CLOSED);
        const composed = compose(found.settings, 'recipient', input);
        return deps.unitOfWork.run<Message, CommunicationsFailure>(market, async () => {
          await syncSession(deps, market, found);
          const message = newMessage(deps, {
            ...composed,
            deliveryId: found.deliveryId,
            courierId: found.contact.courierId,
            channel: 'recipient',
            author: 'recipient',
            via: 'web',
          });
          await deps.repository.addMessage(market, message);
          return ok(message);
        });
      }),
    );
  }
}

interface ReportInput {
  readonly token: string;
  readonly messageId: unknown;
  readonly reason: unknown;
}

export class ReportRecipientMessage extends UseCase<
  ReportInput,
  { readonly reportId: string },
  CommunicationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.report-recipient-message',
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
    input: ReportInput,
  ): Outcome<{ readonly reportId: string }> {
    const { deps } = this;
    const { market } = context;
    const found = await linked(deps, context, input.token);
    if (found === undefined) return err(LINK_UNAVAILABLE);
    return withinPostLimit(deps, context, `link:${input.token}`, () =>
      refusingBrokenRules(async () => {
        const id = input.messageId;
        if (!isId(id) || !enabledFor(found)) return err(MESSAGE_NOT_FOUND);
        return deps.unitOfWork.run<{ reportId: string }, CommunicationsFailure>(
          market,
          async () => {
            const message = await deps.repository.findMessage(market, id);
            if (
              message === null ||
              message.deliveryId !== found.deliveryId ||
              message.channel !== 'recipient'
            ) {
              return err(MESSAGE_NOT_FOUND);
            }
            return report(deps, market, message, 'recipient', input.reason);
          },
        );
      }),
    );
  }
}
