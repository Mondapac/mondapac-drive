import { Body, Controller, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  AddStopNote,
  CorrectStopPin,
  RevealAccessCode,
  UndoStopArrival,
  ViewStopPlace,
} from '../application/use-cases/courier-stop.use-case';
import { answer, idOf, noteBody, parsed, pinBody, stopOf } from './places-http';

/**
 * The courier app's address memory (`Authorization: Bearer <session token>`): the stops of the
 * courier's own running deliveries only.
 */
@ApiTags('places')
@ApiBearerAuth()
@RoutePopulation('courier')
@Controller('places/courier/deliveries/:deliveryId/stops/:stop')
export class CourierPlacesController {
  constructor(
    private readonly viewStop: ViewStopPlace,
    private readonly addNote: AddStopNote,
    private readonly correctPin: CorrectStopPin,
    private readonly undoArrival: UndoStopArrival,
    private readonly revealCode: RevealAccessCode,
  ) {}

  @Get()
  @ReadsSession()
  @ApiOperation({
    summary: 'What is known about a stop: entrance, parking, notes, whether there is a gate code',
  })
  async view(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Param('stop') stop: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return answer(await this.viewStop.execute(context, ref(deliveryId, stop)), res);
  }

  @Post('notes')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Add a note, or set the entrance, parking or gate code (null clears)' })
  async note(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Param('stop') stop: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const target = ref(deliveryId, stop);
    const fields = parsed(noteBody, body);
    return answer(await this.addNote.execute(context, { ...fields, ...target }), res);
  }

  @Post('pin')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'The pin is wrong: the courier is at the right spot' })
  async pin(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Param('stop') stop: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const target = ref(deliveryId, stop);
    const { lat, lng } = parsed(pinBody, body ?? {});
    const sent = lat === undefined || lng === undefined ? {} : { lat, lng };
    return answer(await this.correctPin.execute(context, { ...sent, ...target }), res);
  }

  @Post('access-code/reveal')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'The gate code of the current stop (audited)' })
  async reveal(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Param('stop') stop: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return answer(await this.revealCode.execute(context, ref(deliveryId, stop)), res);
  }

  @Post('arrival/undo')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Take back an automatic arrival within the undo time' })
  async undo(
    @Call() context: CallContext,
    @Param('deliveryId') deliveryId: string,
    @Param('stop') stop: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return answer(await this.undoArrival.execute(context, ref(deliveryId, stop)), res);
  }
}

function ref(deliveryId: string, stop: string) {
  return { deliveryId: idOf<'Delivery'>(deliveryId, 'delivery.not-found'), stop: stopOf(stop) };
}
