import { Controller, Delete, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext, Id } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  FindLowConfidence,
  ForgetPin,
  HidePlaceNote,
  ListPlaces,
  RemoveAccessCode,
  ViewDeliveryChecks,
  ViewGeofenceSummary,
  ViewPlace,
} from '../application/use-cases/admin-places.use-case';
import { answer, idOf, idsQuery, listQuery, parsed, summaryQuery } from './places-http';

const placeId = (raw: string) => idOf<'Place'>(raw, 'places.not-found');

/**
 * The panel's address memory and geofence figures (the admin session cookie; a write needs the
 * CSRF token). No gate code is ever answered.
 */
@ApiTags('places')
@RoutePopulation('admin')
@Controller('places/admin')
export class AdminPlacesController {
  constructor(
    private readonly listPlaces: ListPlaces,
    private readonly viewPlace: ViewPlace,
    private readonly hideNote: HidePlaceNote,
    private readonly removeCode: RemoveAccessCode,
    private readonly forgetPin: ForgetPin,
    private readonly deliveryChecks: ViewDeliveryChecks,
    private readonly lowConfidence: FindLowConfidence,
    private readonly summary: ViewGeofenceSummary,
  ) {}

  @Get('places')
  @ReadsSession()
  @ApiOperation({ summary: "The Market's places, newest first" })
  async list(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { q, cursor, limit } = parsed(listQuery, query);
    const input = {
      limit,
      ...(q === undefined ? {} : { q }),
      ...(cursor === undefined ? {} : { cursor: cursor.toLowerCase() as Id<'Place'> }),
    };
    return answer(await this.listPlaces.execute(context, input), res);
  }

  @Get('places/:placeId')
  @ReadsSession()
  @ApiOperation({ summary: 'A place with its pin and notes' })
  async place(
    @Call() context: CallContext,
    @Param('placeId') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return answer(await this.viewPlace.execute(context, { placeId: placeId(id) }), res);
  }

  @Post('places/:placeId/notes/:noteId/hide')
  @HttpCode(204)
  @ReadsSession()
  @ApiOperation({ summary: 'Hide a note from couriers (audited)' })
  async hide(
    @Call() context: CallContext,
    @Param('placeId') id: string,
    @Param('noteId') noteId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = { placeId: placeId(id), noteId: idOf<'PlaceNote'>(noteId, 'places.not-found') };
    answer(await this.hideNote.execute(context, input), res);
  }

  @Delete('places/:placeId/access-code')
  @HttpCode(204)
  @ReadsSession()
  @ApiOperation({ summary: 'Remove the gate code (audited)' })
  async deleteCode(
    @Call() context: CallContext,
    @Param('placeId') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    answer(await this.removeCode.execute(context, { placeId: placeId(id) }), res);
  }

  @Delete('places/:placeId/pin')
  @HttpCode(204)
  @ReadsSession()
  @ApiOperation({ summary: 'Forget the learned pin and its samples (audited)' })
  async deletePin(
    @Call() context: CallContext,
    @Param('placeId') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    answer(await this.forgetPin.execute(context, { placeId: placeId(id) }), res);
  }

  @Get('deliveries/low-confidence')
  @ReadsSession()
  @ApiOperation({ summary: 'Which of up to 100 deliveries have a doubtful address' })
  async low(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ids = parsed(idsQuery, query).ids.map((id) => id.toLowerCase() as Id<'Delivery'>);
    return answer(await this.lowConfidence.execute(context, { ids }), res);
  }

  @Get('deliveries/:deliveryId')
  @ReadsSession()
  @ApiOperation({ summary: "A delivery's stops: address confidence, place and arrivals" })
  async delivery(
    @Call() context: CallContext,
    @Param('deliveryId') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const deliveryId = idOf<'Delivery'>(id, 'delivery.not-found');
    return answer(await this.deliveryChecks.execute(context, { deliveryId }), res);
  }

  @Get('geofence-summary')
  @ReadsSession()
  @ApiOperation({ summary: 'How automatic arrival did over the last days' })
  async geofence(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return answer(await this.summary.execute(context, parsed(summaryQuery, query)), res);
  }
}
