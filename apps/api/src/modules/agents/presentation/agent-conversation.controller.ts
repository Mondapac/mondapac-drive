import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  MyFlags,
  MyMessages,
  MyPostMessage,
  MyRaiseFlag,
  MyStartThread,
  MyThread,
  MyThreads,
} from '../application/use-cases/conversation.use-case';
import type * as Wire from '../contracts/http';
import {
  answer,
  defined,
  flagBody,
  flagWire,
  messageBody,
  messagesQuery,
  messageWire,
  myFlagsQuery,
  myThreadsQuery,
  pageBody,
  parsed,
  pathId,
  startThreadBody,
  threadBody,
  threadDetailBody,
} from './agents-http';

/**
 * The agent's side of the conversation (the agent cookie session, CSRF on unsafe methods; key
 * `agents.me.converse`): only the calling agent's own threads, from the session, never an id
 * that names the agent.
 */
@ApiTags('agents')
@RoutePopulation('agent')
@Controller('agents/me')
export class AgentConversationController {
  constructor(
    private readonly myThreads: MyThreads,
    private readonly startThread: MyStartThread,
    private readonly myThread: MyThread,
    private readonly myMessages: MyMessages,
    private readonly postMessage: MyPostMessage,
    private readonly raiseFlag: MyRaiseFlag,
    private readonly myFlags: MyFlags,
  ) {}

  @Get('threads')
  @ReadsSession()
  @ApiOperation({ summary: "The agent's threads, by last message, newest first" })
  async threads(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => myThreadsQuery.parse(query));
    return pageBody(answer(await this.myThreads.execute(context, defined(input))), threadBody);
  }

  @Post('threads')
  @ReadsSession()
  @ApiOperation({ summary: 'Open a thread with the admins, with its first message' })
  async start(
    @Call() context: CallContext,
    @Body() body: unknown,
  ): Promise<Wire.ConversationThread> {
    const input = parsed(() => startThreadBody.parse(body));
    return threadBody(answer(await this.startThread.execute(context, defined(input))));
  }

  @Get('threads/:threadId')
  @ReadsSession()
  @ApiOperation({ summary: 'One of the agent own threads with its flags' })
  async thread(
    @Call() context: CallContext,
    @Param('threadId') threadId: string,
  ): Promise<Wire.ThreadDetail> {
    const id = pathId<'Thread'>(threadId, 'agents.thread-not-found');
    return threadDetailBody(answer(await this.myThread.execute(context, { threadId: id })));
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
      answer(await this.myMessages.execute(context, { threadId: id, ...defined(input) })),
      messageWire,
    );
  }

  @Post('threads/:threadId/messages')
  @ReadsSession()
  @ApiOperation({ summary: 'Write in one of the agent own threads' })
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
  @ApiOperation({ summary: 'Raise an issue flag on one of the agent own threads' })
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
  @ApiOperation({ summary: "The agent's flags, newest first" })
  async flags(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => myFlagsQuery.parse(query));
    return pageBody(answer(await this.myFlags.execute(context, defined(input))), flagWire);
  }
}
