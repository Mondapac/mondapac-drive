import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CONVERSATION_REPLY, ME_CONVERSE } from '../../contracts/permissions';
import {
  acknowledgeFlag,
  FLAG_STATUSES,
  MAX_BODY,
  MAX_NOTE,
  MAX_SUBJECT,
  parseText,
  raiseFlag,
  resolveFlag,
  type Flag,
  type FlagStatus,
  type Message,
  type Side,
  type Thread,
} from '../../domain/conversation';
import { AgentsDomainError } from '../../domain/errors';
import { parseCourierId } from '../../domain/referral';
import { adminOf } from '../callers';
import type { AgentsDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  idOf,
  notFound,
  pageFrom,
  pageOf,
  refusingBrokenRules,
  type AgentsFailure,
  type Page,
} from '../failure';
import { ownAgent } from './me.use-case';

// The conversation between an agent and the admins (handoff 56, PR 2). Admin use cases need
// `agents.conversation.reply` and reach every thread of the Market; agent use cases need
// `agents.me.converse` and reach only the calling agent's own threads (a thread of another
// agent answers not-found). Messages are plain text; no event is published and nothing here is
// audited: the messages and flags are themselves the record.

/** Who is talking: a side, the account, and for an agent its own agent id. */
interface Speaker {
  readonly side: Side;
  readonly accountId: string;
  /** The agent's own id; null for an admin, who reaches every thread. */
  readonly agentId: Id<'Agent'> | null;
}

function adminSpeaker(context: CallContext): Promise<Result<Speaker, AgentsFailure>> {
  const accountId = adminOf(context);
  return Promise.resolve(
    accountId === null ? err(ACCESS_DENIED) : ok({ side: 'admin', accountId, agentId: null }),
  );
}

async function agentSpeaker(
  deps: AgentsDependencies,
  context: CallContext,
): Promise<Result<Speaker, AgentsFailure>> {
  const agent = await ownAgent(deps, context);
  if (!agent.ok) return agent;
  return ok({ side: 'agent', accountId: agent.value.accountId, agentId: agent.value.id });
}

/** The thread, if the speaker may see it; another agent's thread does not exist for an agent. */
/**
 * Counts one write (a thread, a message, a flag) of the speaker's account and refuses it past
 * the Market's `agents.messagesPer10Minutes` (Hassan M1 of package 56): admins and agents alike.
 */
async function limited<T>(
  deps: AgentsDependencies,
  context: CallContext,
  speaker: Speaker,
  work: () => Promise<Result<T, AgentsFailure>>,
): Promise<Result<T, AgentsFailure>> {
  const { messagesPer10Minutes } = deps.settings.get(context.market.marketId);
  const counted = await deps.limiter.count(
    'message',
    `${context.market.marketId}:${speaker.accountId}`,
  );
  if (counted.count > messagesPer10Minutes) {
    return err({ code: 'request.throttled', retryAfterSeconds: counted.retryAfterSeconds });
  }
  return work();
}

async function threadOf(
  deps: AgentsDependencies,
  context: CallContext,
  speaker: Speaker,
  threadId: unknown,
): Promise<Thread | null> {
  const thread = await deps.conversations.findThread(
    context.market,
    idOf<'Thread'>(threadId, 'threadId'),
  );
  if (thread === null) return null;
  return speaker.agentId === null || thread.agentId === speaker.agentId ? thread : null;
}

/** A thread for its reader: the unread count is the reader's side's. */
export interface ThreadView {
  readonly thread: Thread;
  readonly unread: number;
}

const viewFor =
  (speaker: Speaker) =>
  (thread: Thread): ThreadView => ({
    thread,
    unread: speaker.side === 'admin' ? thread.unreadByAdmin : thread.unreadByAgent,
  });

/** A thread with its flags, newest flag first. */
export interface ThreadDetail extends ThreadView {
  readonly flags: readonly Flag[];
}

// ------------------------------------------------------------------------------- operations

interface ListThreadsInput {
  readonly agentId?: unknown;
  readonly flag?: unknown;
  readonly cursor?: unknown;
  readonly limit?: unknown;
}

function listThreads(
  deps: AgentsDependencies,
  context: CallContext,
  speaker: Speaker,
  input: ListThreadsInput,
): Promise<Result<Page<ThreadView>, AgentsFailure>> {
  return refusingBrokenRules(() => {
    const page = pageOf(input);
    const agentId =
      speaker.agentId ??
      (input.agentId === undefined ? undefined : idOf<'Agent'>(input.agentId, 'agentId'));
    if (input.flag !== undefined && input.flag !== 'open') {
      throw new AgentsDomainError('validation.failed', 'flag must be open');
    }
    return deps.unitOfWork.run<Page<ThreadView>, AgentsFailure>(
      context.market,
      async () => {
        const rows = await deps.conversations.listThreads(context.market, {
          ...(agentId === undefined ? {} : { agentId }),
          ...(input.flag === 'open' ? { withOpenFlags: true } : {}),
          ...(page.after === undefined ? {} : { after: page.after }),
          limit: page.limit + 1,
        });
        return ok(pageFrom(rows, page.limit, viewFor(speaker)));
      },
      { readOnly: true },
    );
  });
}

interface StartThreadInput {
  readonly agentId?: unknown;
  readonly subject: unknown;
  readonly courierId?: unknown;
  readonly body: unknown;
}

function startThread(
  deps: AgentsDependencies,
  context: CallContext,
  speaker: Speaker,
  input: StartThreadInput,
): Promise<Result<ThreadView, AgentsFailure>> {
  const { market } = context;
  return limited(deps, context, speaker, () =>
    refusingBrokenRules(() => {
      const subject = parseText(input.subject, MAX_SUBJECT, 'subject');
      const body = parseText(input.body, MAX_BODY, 'body');
      const courierId =
        input.courierId === undefined || input.courierId === null
          ? null
          : parseCourierId(input.courierId);
      const agentId = speaker.agentId ?? idOf<'Agent'>(input.agentId, 'agentId');
      return deps.unitOfWork.run<ThreadView, AgentsFailure>(market, async () => {
        const agent = await deps.agents.findById(market, agentId);
        if (agent === null) return err(notFound('agent'));
        if (courierId !== null && speaker.side === 'agent') {
          // An agent writes only about a driver it recruited (now or before).
          const referred = await deps.referrals.list(market, { agentId, courierId, limit: 1 });
          if (referred.length === 0) {
            throw new AgentsDomainError(
              'validation.failed',
              'courierId is not one of your drivers',
            );
          }
        }
        const now = deps.clock.now();
        const thread: Thread = {
          id: deps.ids.next<'Thread'>(),
          agentId,
          courierId,
          subject,
          startedBy: speaker.side,
          startedByAccountId: speaker.accountId,
          createdAt: now,
          lastMessageAt: now,
          unreadByAdmin: 0,
          unreadByAgent: 0,
          openFlags: 0,
        };
        await deps.conversations.addThread(market, thread);
        await deps.conversations.addMessage(market, {
          id: deps.ids.next<'Message'>(),
          threadId: thread.id,
          author: speaker.side,
          authorAccountId: speaker.accountId,
          body,
          createdAt: now,
        });
        const stored = await deps.conversations.findThread(market, thread.id);
        return ok(viewFor(speaker)(stored ?? thread));
      });
    }),
  );
}

function getThread(
  deps: AgentsDependencies,
  context: CallContext,
  speaker: Speaker,
  threadId: unknown,
): Promise<Result<ThreadDetail, AgentsFailure>> {
  return refusingBrokenRules(() =>
    deps.unitOfWork.run<ThreadDetail, AgentsFailure>(
      context.market,
      async () => {
        const thread = await threadOf(deps, context, speaker, threadId);
        if (thread === null) return err(notFound('thread'));
        const flags = await deps.conversations.flagsOf(context.market, thread.id);
        return ok({ ...viewFor(speaker)(thread), flags });
      },
      { readOnly: true },
    ),
  );
}

interface ListMessagesInput {
  readonly threadId: unknown;
  readonly after?: unknown;
  readonly limit?: unknown;
}

/** Oldest first after `after`; reading the last page marks the thread read for the side. */
function listMessages(
  deps: AgentsDependencies,
  context: CallContext,
  speaker: Speaker,
  input: ListMessagesInput,
): Promise<Result<Page<Message>, AgentsFailure>> {
  return refusingBrokenRules(() => {
    const page = pageOf({ limit: input.limit, cursor: input.after });
    return deps.unitOfWork.run<Page<Message>, AgentsFailure>(context.market, async () => {
      const thread = await threadOf(deps, context, speaker, input.threadId);
      if (thread === null) return err(notFound('thread'));
      const rows = await deps.conversations.messages(context.market, thread.id, {
        ...(page.after === undefined ? {} : { after: page.after }),
        limit: page.limit + 1,
      });
      const found = pageFrom(rows, page.limit, (message) => message);
      const newest = rows.length > 0 ? rows[Math.min(rows.length, page.limit) - 1] : undefined;
      const unread = speaker.side === 'admin' ? thread.unreadByAdmin : thread.unreadByAgent;
      if (found.nextCursor === null && unread > 0 && newest !== undefined) {
        await deps.conversations.markRead(
          context.market,
          thread.id,
          speaker.side,
          deps.clock.now(),
          newest.createdAt,
        );
      }
      return ok(found);
    });
  });
}

function postMessage(
  deps: AgentsDependencies,
  context: CallContext,
  speaker: Speaker,
  input: { readonly threadId: unknown; readonly body: unknown },
): Promise<Result<Message, AgentsFailure>> {
  return limited(deps, context, speaker, () =>
    refusingBrokenRules(() => {
      const body = parseText(input.body, MAX_BODY, 'body');
      return deps.unitOfWork.run<Message, AgentsFailure>(context.market, async () => {
        const thread = await threadOf(deps, context, speaker, input.threadId);
        if (thread === null) return err(notFound('thread'));
        const message: Message = {
          id: deps.ids.next<'Message'>(),
          threadId: thread.id,
          author: speaker.side,
          authorAccountId: speaker.accountId,
          body,
          createdAt: deps.clock.now(),
        };
        await deps.conversations.addMessage(context.market, message);
        return ok(message);
      });
    }),
  );
}

function raise(
  deps: AgentsDependencies,
  context: CallContext,
  speaker: Speaker,
  input: { readonly threadId: unknown; readonly title: unknown },
): Promise<Result<Flag, AgentsFailure>> {
  return limited(deps, context, speaker, () =>
    refusingBrokenRules(() => {
      const title = parseText(input.title, MAX_SUBJECT, 'title');
      return deps.unitOfWork.run<Flag, AgentsFailure>(context.market, async () => {
        const thread = await threadOf(deps, context, speaker, input.threadId);
        if (thread === null) return err(notFound('thread'));
        const flag = raiseFlag({
          id: deps.ids.next<'Flag'>(),
          thread,
          title,
          by: speaker.side,
          byAccountId: speaker.accountId,
          now: deps.clock.now(),
        });
        await deps.conversations.addFlag(context.market, flag);
        return ok(flag);
      });
    }),
  );
}

interface ListFlagsInput {
  readonly status?: unknown;
  readonly assignee?: unknown;
  readonly cursor?: unknown;
  readonly limit?: unknown;
}

function listFlags(
  deps: AgentsDependencies,
  context: CallContext,
  speaker: Speaker,
  input: ListFlagsInput,
): Promise<Result<Page<Flag>, AgentsFailure>> {
  return refusingBrokenRules(() => {
    const page = pageOf(input);
    let statuses: FlagStatus[] | undefined;
    if (input.status !== undefined) {
      const named = typeof input.status === 'string' ? input.status.split(',') : [];
      if (
        named.length === 0 ||
        named.some((status) => !(FLAG_STATUSES as readonly string[]).includes(status))
      ) {
        throw new AgentsDomainError(
          'validation.failed',
          'status must be open, acknowledged or resolved',
        );
      }
      statuses = named as FlagStatus[];
    }
    const assignee =
      input.assignee === undefined ? undefined : idOf<'Account'>(input.assignee, 'assignee');
    return deps.unitOfWork.run<Page<Flag>, AgentsFailure>(
      context.market,
      async () => {
        const rows = await deps.conversations.listFlags(context.market, {
          ...(statuses === undefined ? {} : { statuses }),
          ...(assignee === undefined ? {} : { assigneeAccountId: assignee }),
          ...(speaker.agentId === null ? {} : { agentId: speaker.agentId }),
          ...(page.after === undefined ? {} : { after: page.after }),
          limit: page.limit + 1,
        });
        return ok(pageFrom(rows, page.limit, (flag) => flag));
      },
      { readOnly: true },
    );
  });
}

function changeFlag(
  deps: AgentsDependencies,
  context: CallContext,
  flagId: unknown,
  change: (flag: Flag) => Flag,
): Promise<Result<Flag, AgentsFailure>> {
  return refusingBrokenRules(() =>
    deps.unitOfWork.run<Flag, AgentsFailure>(context.market, async () => {
      const flag = await deps.conversations.findFlag(
        context.market,
        idOf<'Flag'>(flagId, 'flagId'),
      );
      if (flag === null) return err(notFound('flag'));
      const changed = change(flag);
      await deps.conversations.saveFlag(context.market, changed, flag);
      return ok(changed);
    }),
  );
}

// --------------------------------------------------------------------------------- admin

const ADMIN_RULE = { kind: 'permissions', allOf: [CONVERSATION_REPLY.key] } as const;
const AGENT_RULE = { kind: 'permissions', allOf: [ME_CONVERSE.key] } as const;

/** Threads of the Market (or of one agent), newest activity first; `flag=open` for open flags. */
export class AdminListThreads extends UseCase<ListThreadsInput, Page<ThreadView>, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.admin-list-threads',
    rule: ADMIN_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(context: CallContext, input: ListThreadsInput) {
    const speaker = await adminSpeaker(context);
    return speaker.ok ? listThreads(this.deps, context, speaker.value, input) : speaker;
  }
}

/** An admin opens a thread with an agent, with its first message. */
export class AdminStartThread extends UseCase<StartThreadInput, ThreadView, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.admin-start-thread',
    rule: ADMIN_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(context: CallContext, input: StartThreadInput) {
    const speaker = await adminSpeaker(context);
    return speaker.ok ? startThread(this.deps, context, speaker.value, input) : speaker;
  }
}

export class AdminGetThread extends UseCase<
  { readonly threadId: unknown },
  ThreadDetail,
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.admin-get-thread',
    rule: ADMIN_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(context: CallContext, input: { readonly threadId: unknown }) {
    const speaker = await adminSpeaker(context);
    return speaker.ok ? getThread(this.deps, context, speaker.value, input.threadId) : speaker;
  }
}

export class AdminListMessages extends UseCase<ListMessagesInput, Page<Message>, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.admin-list-messages',
    rule: ADMIN_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(context: CallContext, input: ListMessagesInput) {
    const speaker = await adminSpeaker(context);
    return speaker.ok ? listMessages(this.deps, context, speaker.value, input) : speaker;
  }
}

export class AdminPostMessage extends UseCase<
  { readonly threadId: unknown; readonly body: unknown },
  Message,
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.admin-post-message',
    rule: ADMIN_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(
    context: CallContext,
    input: { readonly threadId: unknown; readonly body: unknown },
  ) {
    const speaker = await adminSpeaker(context);
    return speaker.ok ? postMessage(this.deps, context, speaker.value, input) : speaker;
  }
}

export class AdminRaiseFlag extends UseCase<
  { readonly threadId: unknown; readonly title: unknown },
  Flag,
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.admin-raise-flag',
    rule: ADMIN_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(
    context: CallContext,
    input: { readonly threadId: unknown; readonly title: unknown },
  ) {
    const speaker = await adminSpeaker(context);
    return speaker.ok ? raise(this.deps, context, speaker.value, input) : speaker;
  }
}

export class AdminListFlags extends UseCase<ListFlagsInput, Page<Flag>, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.admin-list-flags',
    rule: ADMIN_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(context: CallContext, input: ListFlagsInput) {
    const speaker = await adminSpeaker(context);
    return speaker.ok ? listFlags(this.deps, context, speaker.value, input) : speaker;
  }
}

/** An admin acknowledges an open flag and takes it on. */
export class AcknowledgeFlag extends UseCase<
  { readonly flagId: unknown; readonly assigneeAccountId?: unknown },
  Flag,
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.acknowledge-flag',
    rule: ADMIN_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(
    context: CallContext,
    input: { readonly flagId: unknown; readonly assigneeAccountId?: unknown },
  ): Promise<Result<Flag, AgentsFailure>> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    return refusingBrokenRules(() => {
      // An admin takes a flag on themself: naming anyone else is refused (Hassan, PR 2 M2).
      const self = adminOf(context)!;
      if (
        input.assigneeAccountId !== undefined &&
        input.assigneeAccountId !== null &&
        input.assigneeAccountId !== self
      ) {
        throw new AgentsDomainError('validation.failed', 'assigneeAccountId must be your own');
      }
      const assignee = self;
      const now = this.deps.clock.now();
      return changeFlag(this.deps, context, input.flagId, (flag) =>
        acknowledgeFlag(flag, assignee, now),
      );
    });
  }
}

/** An admin resolves an open or acknowledged flag, with an optional note the agent sees. */
export class ResolveFlag extends UseCase<
  { readonly flagId: unknown; readonly note?: unknown },
  Flag,
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.resolve-flag',
    rule: ADMIN_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(
    context: CallContext,
    input: { readonly flagId: unknown; readonly note?: unknown },
  ): Promise<Result<Flag, AgentsFailure>> {
    if (adminOf(context) === null) return err(ACCESS_DENIED);
    return refusingBrokenRules(() => {
      const note =
        input.note === undefined || input.note === null
          ? null
          : parseText(input.note, MAX_NOTE, 'note');
      const now = this.deps.clock.now();
      return changeFlag(this.deps, context, input.flagId, (flag) => resolveFlag(flag, note, now));
    });
  }
}

// --------------------------------------------------------------------------------- agent

export class MyThreads extends UseCase<ListThreadsInput, Page<ThreadView>, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-threads',
    rule: AGENT_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(context: CallContext, input: ListThreadsInput) {
    const speaker = await agentSpeaker(this.deps, context);
    return speaker.ok ? listThreads(this.deps, context, speaker.value, input) : speaker;
  }
}

/** The agent opens a thread with the admins: general, or about one of its drivers. */
export class MyStartThread extends UseCase<StartThreadInput, ThreadView, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-start-thread',
    rule: AGENT_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(context: CallContext, input: StartThreadInput) {
    const speaker = await agentSpeaker(this.deps, context);
    return speaker.ok ? startThread(this.deps, context, speaker.value, input) : speaker;
  }
}

export class MyThread extends UseCase<{ readonly threadId: unknown }, ThreadDetail, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-thread',
    rule: AGENT_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(context: CallContext, input: { readonly threadId: unknown }) {
    const speaker = await agentSpeaker(this.deps, context);
    return speaker.ok ? getThread(this.deps, context, speaker.value, input.threadId) : speaker;
  }
}

export class MyMessages extends UseCase<ListMessagesInput, Page<Message>, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-messages',
    rule: AGENT_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(context: CallContext, input: ListMessagesInput) {
    const speaker = await agentSpeaker(this.deps, context);
    return speaker.ok ? listMessages(this.deps, context, speaker.value, input) : speaker;
  }
}

export class MyPostMessage extends UseCase<
  { readonly threadId: unknown; readonly body: unknown },
  Message,
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-post-message',
    rule: AGENT_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(
    context: CallContext,
    input: { readonly threadId: unknown; readonly body: unknown },
  ) {
    const speaker = await agentSpeaker(this.deps, context);
    return speaker.ok ? postMessage(this.deps, context, speaker.value, input) : speaker;
  }
}

export class MyRaiseFlag extends UseCase<
  { readonly threadId: unknown; readonly title: unknown },
  Flag,
  AgentsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-raise-flag',
    rule: AGENT_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(
    context: CallContext,
    input: { readonly threadId: unknown; readonly title: unknown },
  ) {
    const speaker = await agentSpeaker(this.deps, context);
    return speaker.ok ? raise(this.deps, context, speaker.value, input) : speaker;
  }
}

export class MyFlags extends UseCase<ListFlagsInput, Page<Flag>, AgentsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'agents.my-flags',
    rule: AGENT_RULE,
  };
  constructor(
    gate: UseCaseGate,
    private readonly deps: AgentsDependencies,
  ) {
    super(gate);
  }
  protected async handle(context: CallContext, input: ListFlagsInput) {
    const speaker = await agentSpeaker(this.deps, context);
    // An agent sees its own flags; who handles them is the admins' business.
    const { assignee: _assignee, ...own } = input;
    void _assignee;
    return speaker.ok ? listFlags(this.deps, context, speaker.value, own) : speaker;
  }
}
