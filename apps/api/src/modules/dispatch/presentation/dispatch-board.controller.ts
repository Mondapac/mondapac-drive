import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { SuggestCouriers } from '../application/use-cases/suggest-couriers.use-case';
import {
  ViewDispatchBoard,
  type DispatchBoard,
} from '../application/use-cases/view-dispatch-board.use-case';
import type { CourierSuggestion } from '../domain/board';
import { answer } from './dispatch-http';

type BoardJob = DispatchBoard['jobs'][number];

/** Four decimals, about 11 m: the precision the panel's map gets for any point. */
const round4 = (value: number): number => Math.round(value * 10_000) / 10_000;

const boardJobBody = (job: BoardJob) => ({
  deliveryId: job.deliveryId,
  status: job.status,
  round: job.round,
  opensAt: job.opensAt.toString(),
  temperature: job.temperature,
  pickup: { lat: round4(job.pickup.lat), lng: round4(job.pickup.lng) },
  pendingOffers: job.pendingOffers.map((offer) => ({
    courierId: offer.courierId,
    expiresAt: offer.expiresAt.toString(),
  })),
  assignment:
    job.assignment === null
      ? null
      : {
          courierId: job.assignment.courierId,
          vehicle: job.assignment.vehicle,
          method: job.assignment.method,
          at: job.assignment.at.toString(),
        },
  serviceAreaCode: job.serviceAreaCode,
  manualOnly: job.manualOnly,
  parked: job.parked,
  mode: job.mode.mode,
  modeCause: job.mode.cause,
  suggestion:
    job.suggestion === null
      ? null
      : {
          kind: job.suggestion.kind,
          courierId: job.suggestion.courierId,
          vehicle: job.suggestion.vehicle,
          action: job.suggestion.action,
          etaSeconds: job.suggestion.etaSeconds,
          cost: job.suggestion.cost,
          actualCourierId: job.suggestion.actualCourierId ?? null,
          // Handoff 82: the courier carries a job now; the courier batch matching chose.
          busy: job.suggestion.busy ?? null,
          batchCourierId: job.suggestion.batchCourierId ?? null,
          at: job.suggestion.at.toString(),
        },
});

const suggestionBody = (suggestion: CourierSuggestion) => ({
  courierId: suggestion.courierId,
  vehicle: suggestion.vehicle,
  coldBox: suggestion.coldBox,
  distanceMetres: Math.round(suggestion.distanceMetres),
  idleSince: suggestion.idleSince.toString(),
  declined: suggestion.declined,
  offeredNow: suggestion.offeredNow,
});

/**
 * The dispatch board's reads for dispatchers (the admin session cookie; handoff 63): the open
 * jobs in one read, and the couriers to suggest for one delivery. Read-only: the board acts
 * through the dispatcher routes (assign, redispatch) and delivery's own (cancel).
 */
@ApiTags('dispatch')
@RoutePopulation('admin')
@Controller('dispatch/admin')
export class DispatchBoardController {
  constructor(
    private readonly viewBoard: ViewDispatchBoard,
    private readonly suggest: SuggestCouriers,
  ) {}

  @Get('board')
  @ReadsSession()
  @ApiOperation({
    summary: 'The open dispatch jobs of the Market, for the dispatch board',
    description:
      'Jobs WAITING, OFFERING, ASSIGNED or EXHAUSTED, oldest first, at most 500 (`truncated` ' +
      'when there are more): status, round, the offers still out (courier and expiry), the ' +
      'assignment and the pickup point (4 decimals); never a drop-off or an address. Also the ' +
      "Market's `settings`: offer timeout, rounds, the on-demand due time in minutes, the " +
      'default mode and the smart features. Each job names its mode now and why (`modeCause`: ' +
      'market, area, window, pause or delivery), and the smart choice with its cost terms in ' +
      'minutes. `pauses` in force and `heldCouriers` (kept out of automatic dispatch).',
  })
  async board(@Call() context: CallContext) {
    const board = answer(await this.viewBoard.execute(context, {}));
    return {
      settings: board.settings,
      jobs: board.jobs.map(boardJobBody),
      truncated: board.truncated,
      pauses: board.pauses.map((pause) => ({
        id: pause.id,
        serviceAreaCode: pause.serviceAreaCode,
        reason: pause.reason,
        pausedAt: pause.pausedAt.toString(),
        resumeAt: pause.resumeAt?.toString() ?? null,
      })),
      heldCouriers: board.heldCouriers.map((held) => ({
        courierId: held.courierId,
        setAt: held.setAt.toString(),
      })),
    };
  }

  @Get('deliveries/:deliveryId/couriers')
  @ReadsSession()
  @ApiOperation({
    summary: 'The nearest couriers who can take the delivery now (at most 5)',
    description:
      'Available in fleet, near the pickup and able to carry the parcel, nearest first: ' +
      'vehicle, cold box, distance in metres, idle since, and whether they declined it or hold ' +
      'its offer now. Never a position. Empty once the job is collected or cancelled; 404 ' +
      '`dispatch.not-found` without a job.',
  })
  async couriers(@Call() context: CallContext, @Param('deliveryId') deliveryId: string) {
    const suggestions = answer(await this.suggest.execute(context, { deliveryId }));
    return { couriers: suggestions.map(suggestionBody) };
  }
}
