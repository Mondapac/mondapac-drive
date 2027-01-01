import {
  err,
  ok,
  type CallContext,
  type Id,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  DISPATCH_CHAT,
  RELAY_MANAGE,
  REPORT_MANAGE,
  TRANSCRIPT_VIEW,
} from '../../contracts/permissions';
import {
  dispatchMessageSentAudit,
  relayClosedAudit,
  reportResolvedAudit,
  reportsViewedAudit,
  transcriptViewedAudit,
} from '../../domain/audit-actions';
import type { Call } from '../../domain/call';
import { MAX_NOTE, type Message, type Relay, type Report } from '../../domain/chat';
import { CommunicationsDomainError } from '../../domain/errors';
import { isOpen } from '../../domain/session';
import { parseText } from '../../domain/text';
import { compose, conversationOf, newMessage, syncSession } from '../conversation';
import type { CommunicationsDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  CHAT_CLOSED,
  DELIVERY_NOT_FOUND,
  isId,
  pageFrom,
  pageOf,
  refusingBrokenRules,
  RELAY_NOT_FOUND,
  REPORT_NOT_FOUND,
  type CommunicationsFailure,
  type Page,
} from '../failure';

// The panel's side: the transcript (audited), dispatch messages, reports and relay requests.

export type { CommunicationsFailure };

type Outcome<T> = Promise<Result<T, CommunicationsFailure>>;

function adminOf(context: CallContext): string | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'admin' ? actor.accountId : null;
}

const noteOf = (value: unknown): string | null =>
  value === undefined || value === null ? null : parseText(value, MAX_NOTE, 'note');

export interface TranscriptView {
  readonly deliveryId: string;
  readonly poolNumber: string | null;
  readonly sessionOpen: boolean;
  readonly messages: readonly Message[];
  readonly calls: readonly Call[];
  readonly relays: readonly Relay[];
  readonly readAt: Temporal.Instant;
}

export class ViewTranscript extends UseCase<
  { readonly deliveryId: unknown },
  TranscriptView,
  CommunicationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.view-transcript',
    rule: { kind: 'permissions', allOf: [TRANSCRIPT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly deliveryId: unknown },
  ): Outcome<TranscriptView> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { deps } = this;
    const { market } = context;
    const deliveryId = input.deliveryId;
    if (!isId(deliveryId)) return err(DELIVERY_NOT_FOUND);
    if ((await deps.contacts.of(market, deliveryId)) === undefined) return err(DELIVERY_NOT_FOUND);
    return deps.unitOfWork.run<TranscriptView, CommunicationsFailure>(market, async () => {
      const session = await deps.repository.findSession(market, deliveryId);
      const messages = await deps.repository.messagesOf(market, deliveryId);
      const calls = await deps.repository.callsOf(market, deliveryId);
      const relays = await deps.repository.relaysOf(market, deliveryId);
      const now = deps.clock.now();
      await deps.audit.record(
        context,
        transcriptViewedAudit.entry(deliveryId as Id<'Delivery'>, {
          after: { messages: messages.length, calls: calls.length },
        }),
      );
      return ok({
        deliveryId,
        poolNumber: session?.poolNumber ?? null,
        sessionOpen: session !== null && isOpen(session.closesAt, now),
        messages,
        calls,
        relays,
        readAt: now,
      });
    });
  }
}

export class PostDispatchMessage extends UseCase<
  { readonly deliveryId: unknown; readonly body: unknown },
  Message,
  CommunicationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.post-dispatch-message',
    rule: { kind: 'permissions', allOf: [DISPATCH_CHAT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly deliveryId: unknown; readonly body: unknown },
  ): Outcome<Message> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { deps } = this;
    const { market } = context;
    return refusingBrokenRules(async () => {
      if (!isId(input.deliveryId)) return err(DELIVERY_NOT_FOUND);
      const found = await conversationOf(deps, market, input.deliveryId);
      if (found === undefined) return err(DELIVERY_NOT_FOUND);
      // A dispatcher writes to the courier who carries it; nobody else would read it.
      if (!found.settings.chat.dispatcherEnabled || found.contact.courierId === null) {
        return err(CHAT_CLOSED);
      }
      // A dispatcher's words are not blocked or redacted: they may give the courier a number.
      const composed = compose(
        {
          ...found.settings,
          chat: { ...found.settings.chat, redactContactDetails: false, blockedWords: [] },
        },
        'courier',
        { body: input.body },
      );
      return deps.unitOfWork.run<Message, CommunicationsFailure>(market, async () => {
        await syncSession(deps, market, found);
        const message = newMessage(deps, {
          ...composed,
          deliveryId: found.deliveryId,
          courierId: found.contact.courierId,
          channel: 'dispatch',
          author: 'dispatcher',
          via: 'panel',
        });
        await deps.repository.addMessage(market, message);
        await deps.audit.record(
          context,
          dispatchMessageSentAudit.entry(found.deliveryId as Id<'Delivery'>, {
            after: { messageId: message.id },
          }),
        );
        return ok(message);
      });
    });
  }
}

export interface ReportView {
  readonly report: Report;
  readonly message: Message | null;
}

interface ListInput {
  readonly status?: unknown;
  readonly after?: unknown;
  readonly limit?: unknown;
}

function statusOf<S extends string>(value: unknown, allowed: readonly [S, S]): S {
  const status = value ?? allowed[0];
  if (status !== allowed[0] && status !== allowed[1]) {
    throw new CommunicationsDomainError('validation.failed', `status must be ${allowed.join('|')}`);
  }
  return status as S;
}

export class ListReports extends UseCase<ListInput, Page<ReportView>, CommunicationsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.list-reports',
    rule: { kind: 'permissions', allOf: [REPORT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: ListInput): Outcome<Page<ReportView>> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { deps } = this;
    const { market } = context;
    return refusingBrokenRules(async () => {
      const page = pageOf(input);
      const status = statusOf(input.status, ['open', 'resolved']);
      return deps.unitOfWork.run<Page<ReportView>, CommunicationsFailure>(market, async () => {
        const rows = await deps.repository.listReports(market, {
          status,
          ...(page.after === undefined ? {} : { after: page.after }),
          limit: page.limit + 1,
        });
        const found = pageFrom(
          rows,
          page.limit,
          (row) => row.report.id,
          (row) => row,
        );
        await deps.audit.record(
          context,
          reportsViewedAudit.entry(status, {
            after: {
              count: found.items.length,
              reportIds: found.items.map((row) => row.report.id),
            },
          }),
        );
        return ok(found);
      });
    });
  }
}

export class ResolveReport extends UseCase<
  { readonly reportId: unknown; readonly note?: unknown },
  ReportView,
  CommunicationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.resolve-report',
    rule: { kind: 'permissions', allOf: [REPORT_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly reportId: unknown; readonly note?: unknown },
  ): Outcome<ReportView> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { deps } = this;
    const { market } = context;
    return refusingBrokenRules(async () => {
      const id = input.reportId;
      if (!isId(id)) return err(REPORT_NOT_FOUND);
      const note = noteOf(input.note);
      return deps.unitOfWork.run<ReportView, CommunicationsFailure>(market, async () => {
        const found = await deps.repository.findReport(market, id);
        if (found === null) return err(REPORT_NOT_FOUND);
        const message = await deps.repository.findMessage(market, found.messageId);
        if (found.status === 'resolved') return ok({ report: found, message });
        const resolved: Report = {
          ...found,
          status: 'resolved',
          resolvedAt: deps.clock.now(),
          note,
        };
        await deps.repository.saveReport(market, resolved);
        await deps.audit.record(
          context,
          reportResolvedAudit.entry(resolved.id, {
            after: { deliveryId: resolved.deliveryId as Id<'Delivery'> },
          }),
        );
        return ok({ report: resolved, message });
      });
    });
  }
}

export class ListRelays extends UseCase<ListInput, Page<Relay>, CommunicationsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.list-relays',
    rule: { kind: 'permissions', allOf: [RELAY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: ListInput): Outcome<Page<Relay>> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { deps } = this;
    const { market } = context;
    return refusingBrokenRules(async () => {
      const page = pageOf(input);
      const status = statusOf(input.status, ['open', 'closed']);
      return deps.unitOfWork.run<Page<Relay>, CommunicationsFailure>(
        market,
        async () => {
          const rows = await deps.repository.listRelays(market, {
            status,
            ...(page.after === undefined ? {} : { after: page.after }),
            limit: page.limit + 1,
          });
          return ok(
            pageFrom(
              rows,
              page.limit,
              (row) => row.id,
              (row) => row,
            ),
          );
        },
        { readOnly: true },
      );
    });
  }
}

export class CloseRelay extends UseCase<
  { readonly relayId: unknown; readonly note?: unknown },
  Relay,
  CommunicationsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'communications.close-relay',
    rule: { kind: 'permissions', allOf: [RELAY_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommunicationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly relayId: unknown; readonly note?: unknown },
  ): Outcome<Relay> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    const { deps } = this;
    const { market } = context;
    return refusingBrokenRules(async () => {
      const id = input.relayId;
      if (!isId(id)) return err(RELAY_NOT_FOUND);
      const note = noteOf(input.note);
      return deps.unitOfWork.run<Relay, CommunicationsFailure>(market, async () => {
        const found = await deps.repository.findRelay(market, id);
        if (found === null) return err(RELAY_NOT_FOUND);
        if (found.status === 'closed') return ok(found);
        const closed: Relay = { ...found, status: 'closed', closedAt: deps.clock.now(), note };
        await deps.repository.saveRelay(market, closed);
        await deps.audit.record(
          context,
          relayClosedAudit.entry(closed.id, {
            after: { deliveryId: closed.deliveryId as Id<'Delivery'> },
          }),
        );
        return ok(closed);
      });
    });
  }
}
