import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  CloseRelay,
  ListRelays,
  ListReports,
  PostDispatchMessage,
  ResolveReport,
  ViewTranscript,
} from '../application/use-cases/admin.use-case';
import type * as Wire from '../contracts/http';
import {
  answer,
  callWire,
  dispatchPostBody,
  listQuery,
  messageWire,
  noteBody,
  parsed,
  relayWire,
  reportWire,
} from './communications-http';

/** The panel: transcripts (audited), dispatch messages, reported messages and relay requests. */
@ApiTags('communications')
@RoutePopulation('admin')
@Controller('communications/admin')
export class AdminCommunicationsController {
  constructor(
    private readonly viewTranscript: ViewTranscript,
    private readonly postMessage: PostDispatchMessage,
    private readonly listReports: ListReports,
    private readonly resolveReport: ResolveReport,
    private readonly listRelays: ListRelays,
    private readonly closeRelay: CloseRelay,
  ) {}

  @Get('deliveries/:deliveryId/transcript')
  @ReadsSession()
  @ApiOperation({ summary: "A delivery's chat and masked-call log (audited)" })
  async transcript(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
  ): Promise<Wire.DeliveryTranscript> {
    const view = answer(await this.viewTranscript.execute(context, { deliveryId }));
    return {
      deliveryId: view.deliveryId,
      poolNumber: view.poolNumber,
      sessionOpen: view.sessionOpen,
      messages: view.messages.map((message) => messageWire(message)),
      calls: view.calls.map((call) => callWire(call, view.readAt)),
      relays: view.relays.map(relayWire),
    };
  }

  @Post('deliveries/:deliveryId/messages')
  @ReadsSession()
  @ApiOperation({ summary: "Write to the courier in a delivery's dispatch chat" })
  async post(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Body() body: unknown,
  ): Promise<Wire.ChatMessage> {
    const input = parsed(dispatchPostBody, body);
    return messageWire(
      answer(await this.postMessage.execute(context, { deliveryId, body: input.body })),
    );
  }

  @Get('reports')
  @ReadsSession()
  @ApiOperation({ summary: 'Reported messages, newest first' })
  async reports(
    @Call() context: CallContext,
    @Query() query: unknown,
  ): Promise<Wire.Page<Wire.MessageReport>> {
    const page = answer(await this.listReports.execute(context, parsed(listQuery, query)));
    return { items: page.items.map(reportWire), next: page.next };
  }

  @Post('reports/:reportId/resolve')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Resolve a reported message' })
  async resolve(
    @Call() context: CallContext,
    @Param('reportId') reportId: string,
    @Body() body: unknown,
  ): Promise<Wire.MessageReport> {
    const { note } = parsed(noteBody, body);
    return reportWire(answer(await this.resolveReport.execute(context, { reportId, note })));
  }

  @Get('relays')
  @ReadsSession()
  @ApiOperation({ summary: 'Relay requests, newest first' })
  async relays(
    @Call() context: CallContext,
    @Query() query: unknown,
  ): Promise<Wire.Page<Wire.RelayRequest>> {
    const page = answer(await this.listRelays.execute(context, parsed(listQuery, query)));
    return { items: page.items.map(relayWire), next: page.next };
  }

  @Post('relays/:relayId/close')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Close a relay request' })
  async close(
    @Call() context: CallContext,
    @Param('relayId') relayId: string,
    @Body() body: unknown,
  ): Promise<Wire.RelayRequest> {
    const { note } = parsed(noteBody, body);
    return relayWire(answer(await this.closeRelay.execute(context, { relayId, note })));
  }
}
