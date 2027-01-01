import { RequiresApiScope } from '../../../platform/api-key-policy';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Param,
  Post,
  Put,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { parseId, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { ZodError } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  OverrideScanGuard,
  RecordParcelScans,
  SetParcels,
  ViewAssignmentParcels,
  ViewBookingLabels,
  ViewCustody,
  ViewParcelLabels,
  type CustodyView,
  type LabelSheet,
  type ParcelsSet,
} from '../application/use-cases/parcel-custody.use-case';
import { parcelLabelsPdf } from '../infrastructure/parcel-label-pdf';
import { custodyOverrideBody, scansBody, setParcelsBody } from './delivery.schemas';

// Parcel scanning, chain of custody and labels (package 93).

const STATUS: Readonly<Record<string, number>> = {
  ...(ACCESS_DENIED_STATUS as Readonly<Record<string, number>>),
  'delivery.not-found': 404,
  'parcel.override-not-needed': 409,
  'parcel.locked': 409,
  'parcel.too-many-changes': 409,
  'parcel.too-many-scans': 429,
};

function answer<T>(result: Result<T, { readonly code: string; readonly message?: string }>): T {
  if (result.ok) return result.value;
  const status = STATUS[result.error.code] ?? 422;
  throw new HttpException(
    { statusCode: status, code: result.error.code, message: result.error.message },
    status,
  );
}

function parsed<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ZodError) {
      throw new HttpException(
        {
          statusCode: 400,
          code: 'validation.failed',
          details: {
            fields: error.issues
              .slice(0, 10)
              .map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
          },
        },
        400,
      );
    }
    throw error;
  }
}

function deliveryIdOf(raw: string): Id<'Delivery'> {
  const parsedId = parseId<'Delivery'>(raw);
  if (!parsedId.ok) throw new HttpException({ statusCode: 404, code: 'delivery.not-found' }, 404);
  return parsedId.value;
}

/** A delivery's parcels after the merchant set them (PUT parcels, or the ready signal). */
export function presentParcels(set: ParcelsSet) {
  return {
    deliveryId: set.deliveryId,
    parcels: set.parcels.map((label) => ({
      seq: label.seq,
      code: label.code,
      source: label.source,
    })),
    changed: set.changed,
  };
}

function presentCustody(view: CustodyView) {
  return {
    policy: view.policy,
    labelFormat: view.labelFormat,
    parcels: view.parcels,
    guards: view.guards,
    entries: view.entries.map((entry) => ({ ...entry, at: entry.at.toString() })),
  };
}

function sendLabels(res: Response, sheet: LabelSheet): void {
  const pdf = parcelLabelsPdf(sheet);
  const name = `labels-${sheet.deliveryNumber ?? 'delivery'}.pdf`;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(200).end(pdf);
}

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

@ApiTags('delivery')
@ApiBearerAuth()
@RoutePopulation('courier')
@Controller('delivery/courier')
export class CourierParcelController {
  constructor(
    private readonly viewParcels: ViewAssignmentParcels,
    private readonly recordScans: RecordParcelScans,
  ) {}

  @Get('deliveries/:id/parcels')
  @ReadsSession()
  @ApiOperation({
    summary: "The parcels of the courier's job, what was scanned, and the scan guards",
  })
  async parcels(@Call() context: CallContext, @Param('id') id: string) {
    return answer(await this.viewParcels.execute(context, { deliveryId: deliveryIdOf(id) }));
  }

  @Post('deliveries/:id/scans')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: 'Record parcel scans at pickup or at the drop-off',
    description:
      'Each read is logged in the chain of custody with the method (camera or manual with a ' +
      'reason) and the courier position. Answers matched, missing and extra codes; an extra ' +
      "code of the courier's other job names its delivery number.",
  })
  async scans(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const deliveryId = deliveryIdOf(id);
    const input = parsed(() => scansBody.parse(body));
    return answer(await this.recordScans.execute(context, { deliveryId, ...input }));
  }
}

@ApiTags('delivery')
@RoutePopulation('admin')
@Controller('delivery/admin')
export class AdminCustodyController {
  constructor(
    private readonly viewCustody: ViewCustody,
    private readonly overrideGuard: OverrideScanGuard,
    private readonly viewLabels: ViewParcelLabels,
  ) {}

  @Get('deliveries/:id/custody')
  @ReadsSession()
  @ApiOperation({ summary: "The delivery's parcels, scan rules, guards and chain of custody" })
  async custody(@Call() context: CallContext, @Param('id') id: string) {
    return presentCustody(
      answer(await this.viewCustody.execute(context, { deliveryId: deliveryIdOf(id) })),
    );
  }

  @Post('deliveries/:id/custody/override')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Lift a blocked parcel-scan guard of a stage, with a reason (audited)',
  })
  async override(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const deliveryId = deliveryIdOf(id);
    const input = parsed(() => custodyOverrideBody.parse(body));
    return presentCustody(
      answer(await this.overrideGuard.execute(context, { deliveryId, ...input })),
    );
  }

  @Get('deliveries/:id/labels.pdf')
  @ReadsSession()
  @ApiOperation({ summary: "The delivery's parcel labels as a PDF, one A6 page per parcel" })
  async labels(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res() res: Response,
  ): Promise<void> {
    sendLabels(
      res,
      answer(await this.viewLabels.execute(context, { deliveryId: deliveryIdOf(id) })),
    );
  }
}

@ApiTags('delivery')
@RoutePopulation('merchant')
@Controller('delivery')
export class MerchantLabelController {
  constructor(
    private readonly viewLabels: ViewBookingLabels,
    private readonly setParcels: SetParcels,
  ) {}

  @Put('deliveries/:id/parcels')
  @RequiresApiScope('deliveries:write')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: "Set the parcels of the merchant's booking once they are packed",
    description:
      'The list replaces the booked one, with the same rules as at booking. Parcel i keeps its ' +
      'Drive code, so a printed label stays right. 409 `parcel.locked` after the pickup or once ' +
      'the courier has scanned a parcel. Price and vehicle do not change.',
  })
  async parcels(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const deliveryId = deliveryIdOf(id);
    const input = parsed(() => setParcelsBody.parse(body));
    return presentParcels(
      answer(await this.setParcels.execute(context, { deliveryId, parcels: input.parcels })),
    );
  }

  @Get('deliveries/:id/labels.pdf')
  @RequiresApiScope('deliveries:read')
  @ReadsSession()
  @ApiOperation({ summary: "The parcel labels of the merchant's booking as a PDF" })
  async labels(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res() res: Response,
  ): Promise<void> {
    sendLabels(
      res,
      answer(await this.viewLabels.execute(context, { deliveryId: deliveryIdOf(id) })),
    );
  }
}
