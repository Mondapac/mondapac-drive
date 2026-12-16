import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  ConfirmSuggestion,
  DeclineDirectAssignment,
  PauseAutomation,
  ResumeAutomation,
  SetCourierManualOnly,
  SetDeliveryManualOnly,
  ViewDirectAssignment,
} from '../application/use-cases/smart-dispatch.use-cases';
import type { DispatchJob } from '../domain/dispatch-job';
import type { DispatchPause } from '../domain/smart-dispatch';
import { answer, parsed } from './dispatch-http';
import {
  confirmSuggestionBody,
  declineDirectBody,
  emptyBody,
  manualOnlyBody,
  pauseBody,
} from './dispatch.schemas';

const pauseView = (pause: DispatchPause) => ({
  id: pause.id,
  serviceAreaCode: pause.serviceAreaCode,
  reason: pause.reason,
  pausedAt: pause.pausedAt.toString(),
  resumeAt: pause.resumeAt?.toString() ?? null,
  endedAt: pause.endedAt?.toString() ?? null,
});

const jobState = (job: DispatchJob) => ({
  deliveryId: job.deliveryId,
  status: job.status,
  manualOnly: job.manualOnly === true,
  assignment:
    job.assignment === undefined
      ? null
      : { courierId: job.assignment.courierId, method: job.assignment.method },
});

/**
 * The dispatcher's manual overrides of smart dispatch (handoff 80; the admin session cookie):
 * pause and resume automatic dispatch for the Market or an area, mark a delivery or a courier
 * "manual only", and confirm the smart dispatcher's suggestion in assisted mode. Every action is
 * audited; a manual decision always wins over automation.
 */
@ApiTags('dispatch')
@RoutePopulation('admin')
@Controller('dispatch/admin')
export class SmartDispatchController {
  constructor(
    private readonly pause: PauseAutomation,
    private readonly resume: ResumeAutomation,
    private readonly deliveryManualOnly: SetDeliveryManualOnly,
    private readonly courierManualOnly: SetCourierManualOnly,
    private readonly confirm: ConfirmSuggestion,
  ) {}

  @Post('pauses')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Pause automatic dispatch for the Market or one area (audited)',
    description:
      '`serviceAreaCode` null for the whole Market; `reason` one line of at most 200 ' +
      'characters; `resumeAt` (ISO instant, within 7 days) ends it by itself. While it holds, ' +
      'due jobs wait unassigned for a dispatcher; offers already out run their course.',
  })
  async createPause(@Call() context: CallContext, @Body() body: unknown) {
    const input = parsed(() => pauseBody.parse(body));
    return pauseView(answer(await this.pause.execute(context, input)));
  }

  @Post('pauses/:pauseId/resume')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Resume automatic dispatch (audited)' })
  async resumePause(
    @Call() context: CallContext,
    @Param('pauseId') pauseId: string,
    @Body() body: unknown,
  ) {
    parsed(() => emptyBody.parse(body));
    return pauseView(answer(await this.resume.execute(context, { pauseId })));
  }

  @Post('deliveries/:deliveryId/manual-only')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Mark a delivery "manual only", or give it back to automatic dispatch (audited)',
    description: 'Marked: offers out are withdrawn and the sweep never offers or assigns it.',
  })
  async setDeliveryManualOnly(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Body() body: unknown,
  ) {
    const { manualOnly } = parsed(() => manualOnlyBody.parse(body));
    return jobState(
      answer(await this.deliveryManualOnly.execute(context, { deliveryId, manualOnly })),
    );
  }

  @Post('couriers/:courierId/manual-only')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Keep a courier out of automatic dispatch, or let them back in (audited)',
  })
  async setCourierManualOnly(
    @Call() context: CallContext,
    @Param('courierId') courierId: string,
    @Body() body: unknown,
  ) {
    const { manualOnly } = parsed(() => manualOnlyBody.parse(body));
    return answer(await this.courierManualOnly.execute(context, { courierId, manualOnly }));
  }

  @Post('deliveries/:deliveryId/confirm-suggestion')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: "Confirm the smart dispatcher's suggestion (assisted mode, audited)",
    description:
      '`courierId`: the suggested courier as the board showed it. 409 ' +
      '`dispatch.suggestion-stale` when the suggestion changed or the courier is no longer free.',
  })
  async confirmSuggestion(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Body() body: unknown,
  ) {
    const { courierId } = parsed(() => confirmSuggestionBody.parse(body));
    return jobState(answer(await this.confirm.execute(context, { deliveryId, courierId })));
  }
}

/**
 * The courier app's view of a delivery given directly to an employee (handoff 80; bearer
 * session): whether it may be declined, and the decline with a reason.
 */
@ApiTags('dispatch')
@ApiBearerAuth()
@RoutePopulation('courier')
@Controller('dispatch/courier/assignments/:deliveryId')
export class CourierAssignmentsController {
  constructor(
    private readonly view: ViewDirectAssignment,
    private readonly decline: DeclineDirectAssignment,
  ) {}

  @Get()
  @ReadsSession()
  @ApiOperation({
    summary: 'Whether a delivery the courier holds came directly, and the reasons to decline it',
  })
  async assignment(@Call() context: CallContext, @Param('deliveryId') deliveryId: string) {
    return answer(await this.view.execute(context, { deliveryId }));
  }

  @Post('decline')
  @HttpCode(204)
  @ReadsSession()
  @ApiOperation({
    summary: 'Decline a direct assignment with a reason (employees, before pickup)',
    description: '404 when the delivery is not directly the courier’s; 400 for another reason.',
  })
  async declineAssignment(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Body() body: unknown,
  ): Promise<void> {
    const { reason } = parsed(() => declineDirectBody.parse(body));
    answer(await this.decline.execute(context, { deliveryId, reason }));
  }
}
