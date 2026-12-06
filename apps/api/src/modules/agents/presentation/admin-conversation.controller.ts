import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  AcknowledgeFlag,
  AdminGetThread,
  AdminListFlags,
  AdminListMessages,
  AdminListThreads,
  AdminPostMessage,
  AdminRaiseFlag,
  AdminStartThread,
  ResolveFlag,
} from '../application/use-cases/conversation.use-case';
import type * as Wire from '../contracts/http';
import {
  acknowledgeBody,
  answer,
  defined,
  flagBody,
  flagsQuery,
  flagWire,
  messageBody,
  messagesQuery,
  messageWire,
  pageBody,
  parsed,
  pathId,
  resolveBody,
  startThreadBody,
  threadBody,
  threadDetailBody,
  threadsQuery,
} from './agents-http';

/**
 * The admins' side of the agent conversation (the admin cookie session, CSRF on unsafe
 * methods; key `agents.conversation.reply`): threads with any agent of the Market, their
 * messages, and the issue flags admins acknowledge and resolve.
 */
@ApiTags('agents')
@RoutePopulation('admin')
@Controller('agents/admin')
export class AdminConversationController {
  constructor(
    private readonly listThreads: AdminListThreads,
    private readonly startThread: AdminStartThread,
    private readonly getThread: AdminGetThread,
    private readonly listMessages: AdminListMessages,
    private readonly postMessage: AdminPostMessage,
    private readonly raiseFlag: AdminRaiseFlag,
    private readonly listFlags: AdminListFlags,
    private readonly acknowledge: AcknowledgeFlag,
    private readonly resolve: ResolveFlag,
  ) {}

  @Get('threads')
  @ReadsSession()
  @ApiOperation({ summary: 'Conversation threads, by last message, newest first' })
  async threads(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => threadsQuery.parse(query));
    return pageBody(answer(await this.listThreads.execute(context, defined(input))), threadBody);
  }

  @Post('agents/:agentId/threads')
  @ReadsSession()
  @ApiOperation({ summary: 'Open a thread with an agent, with its first message' })
  async start(
    @Call() context: CallContext,
    @Param('agentId') agentId: string,
    @Body() body: unknown,
  ): Promise<Wire.ConversationThread> {
    const id = pathId<'Agent'>(agentId, 'agents.agent-not-found');
    const input = parsed(() => startThreadBody.parse(body));
    return threadBody(
      answer(await this.startThread.execute(context, { agentId: id, ...defined(input) })),
    );
  }

  @Get('threads/:threadId')
  @ReadsSession()
  @ApiOperation({ summary: 'One thread with its flags' })
  async thread(
    @Call() context: CallContext,
    @Param('threadId') threadId: string,
  ): Promise<Wire.ThreadDetail> {
    const id = pathId<'Thread'>(threadId, 'agents.thread-not-found');
    return threadDetailBody(answer(await this.getThread.execute(context, { threadId: id })));
  }

  @Get('threads/:threadId/messages')
  @ReadsSession()
  @ApiOperation({ summary: "A thread's messages, oldest first; the last page marks it read" })
  async messages(
    @Call() context: CallContext,
    @Param('threadId') threadId: string,
    @Query() query: unknown,
  ) {
    const id = pathId<'Thread'>(threadId, 'agents.thread-not-found');
    const input = parsed(() => messagesQuery.parse(query));
    return pageBody(
      answer(await this.listMessages.execute(context, { threadId: id, ...defined(input) })),
      messageWire,
    );
  }

  @Post('threads/:threadId/messages')
  @ReadsSession()
  @ApiOperation({ summary: 'Reply in a thread' })
  async post(
    @Call() context: CallContext,
    @Param('threadId') threadId: string,
    @Body() body: unknown,
  ): Promise<Wire.ConversationMessage> {
    const id = pathId<'Thread'>(threadId, 'agents.thread-not-found');
    const input = parsed(() => messageBody.parse(body));
    return messageWire(answer(await this.postMessage.execute(context, { threadId: id, ...input })));
  }

  @Post('threads/:threadId/flags')
  @ReadsSession()
  @ApiOperation({ summary: 'Raise an issue flag on a thread' })
  async raise(
    @Call() context: CallContext,
    @Param('threadId') threadId: string,
    @Body() body: unknown,
  ): Promise<Wire.IssueFlag> {
    const id = pathId<'Thread'>(threadId, 'agents.thread-not-found');
    const input = parsed(() => flagBody.parse(body));
    return flagWire(answer(await this.raiseFlag.execute(context, { threadId: id, ...input })));
  }

  @Get('flags')
  @ReadsSession()
  @ApiOperation({ summary: 'Issue flags by status and assignee, newest first' })
  async flags(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => flagsQuery.parse(query));
    return pageBody(answer(await this.listFlags.execute(context, defined(input))), flagWire);
  }

  @Post('flags/:flagId/acknowledge')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Acknowledge an open flag, optionally naming who takes it on' })
  async acknowledgeFlag(
    @Call() context: CallContext,
    @Param('flagId') flagId: string,
    @Body() body: unknown,
  ): Promise<Wire.IssueFlag> {
    const id = pathId<'Flag'>(flagId, 'agents.flag-not-found');
    const input = parsed(() => acknowledgeBody.parse(body ?? {}));
    return flagWire(
      answer(await this.acknowledge.execute(context, { flagId: id, ...defined(input) })),
    );
  }

  @Post('flags/:flagId/resolve')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Resolve a flag, with an optional note the agent sees' })
  async resolveFlag(
    @Call() context: CallContext,
    @Param('flagId') flagId: string,
    @Body() body: unknown,
  ): Promise<Wire.IssueFlag> {
    const id = pathId<'Flag'>(flagId, 'agents.flag-not-found');
    const input = parsed(() => resolveBody.parse(body ?? {}));
    return flagWire(answer(await this.resolve.execute(context, { flagId: id, ...defined(input) })));
  }
}
