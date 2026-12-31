import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { RescueDelivery } from '../application/use-cases/rescue-delivery.use-case';
import { ViewEtaWatch, ViewRescueOptions } from '../application/use-cases/rescue-view.use-case';
import { isCold, lateMinutes, type WatchRecord } from '../domain/eta-watch';
import { answer, parsed } from './dispatch-http';
import { assignBody } from './dispatch.schemas';

const watchItemBody = (record: WatchRecord) => ({
  deliveryId: record.deliveryId,
  state: record.state,
  phase: record.phase,
  dueAt: record.dueAt.toString(),
  predictedAt: record.predictedAt?.toString() ?? null,
  lateMinutes: record.predictedAt === null ? null : lateMinutes(record.predictedAt, record.dueAt),
  courierId: record.courierId,
  temperature: record.temperature,
  coldPriority: isCold(record.temperature),
  since: (record.since ?? record.checkedAt).toString(),
  notified: { recipient: record.notifiedRecipient, merchant: record.notifiedMerchant },
  rescuable: record.phase !== 'to-dropoff',
  shadowRescue:
    record.shadowRescue === null
      ? null
      : {
          courierId: record.shadowRescue.courierId,
          gainMinutes: record.shadowRescue.gainMinutes,
          at: record.shadowRescue.at.toString(),
        },
  lastRescue:
    record.lastRescue === null
      ? null
      : {
          courierId: record.lastRescue.courierId,
          at: record.lastRescue.at.toString(),
          method: record.lastRescue.method,
        },
});

/**
 * The delay watch and rescue for dispatchers (handoff 96; the admin session cookie): the at-risk
 * and late deliveries for the board, the couriers one delivery may move to, and the move itself.
 * Ids, times, minutes and distances only: never a position or an address.
 */
@ApiTags('dispatch')
@RoutePopulation('admin')
@Controller('dispatch/admin')
export class RescueController {
  constructor(
    private readonly viewWatch: ViewEtaWatch,
    private readonly viewOptions: ViewRescueOptions,
    private readonly rescue: RescueDelivery,
  ) {}

  @Get('eta-watch')
  @ReadsSession()
  @ApiOperation({
    summary: 'Deliveries at risk of being late, and late ones (the delay watch)',
    description:
      "The Market's watch settings (state, interval, automatic rescue, AI explanation), when it " +
      'last checked, `counts` and the open deliveries at risk or late, chilled and frozen first, ' +
      'then late, then most late: phase, due and predicted times, minutes late (negative: to ' +
      'spare), courier, whom it told, the shadow rescue choice and the last rescue. Empty when ' +
      'the watch is off.',
  })
  async watch(@Call() context: CallContext) {
    const view = answer(await this.viewWatch.execute(context, {}));
    const items = view.items.map(watchItemBody);
    return {
      settings: view.settings,
      checkedAt: view.checkedAt?.toString() ?? null,
      counts: {
        atRisk: items.filter((item) => item.state === 'at-risk').length,
        late: items.filter((item) => item.state === 'late').length,
      },
      items,
    };
  }

  @Get('deliveries/:deliveryId/rescue-options')
  @ReadsSession()
  @ApiOperation({
    summary: 'The couriers a delivery may be moved to, soonest first (at most 5)',
    description:
      'Available, near the pickup, able to carry the parcel and free: vehicle, cold box, ' +
      'distance to the pickup, predicted seconds to the drop-off and the minutes saved against ' +
      "the courier who has it now; `suggestedCourierId` saves at least the Market's minutes. " +
      '`rescuable` false (`collected`, `not-open`) once the parcel is collected or the job is ' +
      'over. 404 `dispatch.not-found` without a job.',
  })
  async options(@Call() context: CallContext, @Param('deliveryId') deliveryId: string) {
    const found = answer(await this.viewOptions.execute(context, { deliveryId }));
    return {
      deliveryId: found.deliveryId,
      rescuable: found.rescuable,
      reason: found.reason,
      current: found.current,
      candidates: found.candidates.map((candidate) => ({
        courierId: candidate.courierId,
        vehicle: candidate.vehicle,
        coldBox: candidate.coldBox,
        etaSeconds: candidate.etaSeconds,
        distanceMetres: Math.round(candidate.distanceMetres),
        gainMinutes: candidate.gainMinutes,
      })),
      suggestedCourierId: found.suggestedCourierId,
    };
  }

  @Post('deliveries/:deliveryId/rescue')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Move a delivery to another courier before pickup (audited)',
    description:
      'Like an assignment by hand: offers still out are withdrawn and the courier who had it ' +
      'is released. 409 `dispatch.rescue-not-possible` once the parcel is collected or the job ' +
      'is over; 422 `dispatch.courier-not-active`.',
  })
  async move(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Body() body: unknown,
  ) {
    const input = parsed(() => assignBody.parse(body));
    return answer(await this.rescue.execute(context, { deliveryId, ...input }));
  }
}
