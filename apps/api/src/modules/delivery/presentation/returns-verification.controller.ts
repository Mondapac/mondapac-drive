import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Param,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { parseId, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { ZodError } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  MAX_ID_IMAGE_BYTES,
  RecordIdCheck,
  UploadIdImage,
  ViewAssignmentChecks,
  ViewDeliveryChecks,
  ViewIdImage,
  type DeliveryChecksView,
} from '../application/use-cases/returns-verification.use-case';
import { BearerSessionRequiredGuard } from './bearer-session-required.guard';
import { idCheckBody } from './delivery.schemas';

// Returns, multi-seller orders and the ID check at the door (package 102).

const STATUS: Readonly<Record<string, number>> = {
  ...(ACCESS_DENIED_STATUS as Readonly<Record<string, number>>),
  'delivery.not-found': 404,
  'id-image.not-found': 404,
  'id-image.too-large': 413,
  'id-image.unsupported-type': 415,
  'id-image.limit-reached': 409,
  'id-image.storage-unavailable': 503,
  'verification.not-needed': 409,
  'verification.wrong-stage': 409,
  'verification.image-off': 409,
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

function idOf<T extends string>(raw: string, code: string): Id<T> {
  const parsedId = parseId<T>(raw);
  if (!parsedId.ok) throw new HttpException({ statusCode: 404, code }, 404);
  return parsedId.value;
}

function presentChecks(view: DeliveryChecksView) {
  return {
    ...view,
    ...(view.return === undefined ? {} : { return: { ...view.return } }),
    checks: view.checks.map((check) => ({ ...check, at: check.at.toString() })),
  };
}

@ApiTags('delivery')
@ApiBearerAuth()
@RoutePopulation('courier')
@Controller('delivery/courier')
export class CourierChecksController {
  constructor(
    private readonly viewChecks: ViewAssignmentChecks,
    private readonly recordCheck: RecordIdCheck,
    private readonly uploadImage: UploadIdImage,
  ) {}

  @Get('deliveries/:id/checks')
  @ReadsSession()
  @ApiOperation({
    summary:
      "Whether the courier's job is a return, its place in a multi-seller order, and the ID check it needs",
  })
  async checks(@Call() context: CallContext, @Param('id') id: string) {
    return answer(
      await this.viewChecks.execute(context, {
        deliveryId: idOf<'Delivery'>(id, 'delivery.not-found'),
      }),
    );
  }

  @Post('deliveries/:id/id-check')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: "Record the recipient's ID and age check at the drop-off",
    description:
      'A pass needs the document type, an expiry that has not passed and, with a minimum age, ' +
      'the birth date (read to work out the age, never kept). A refusal needs its reason: the ' +
      'delivery fails and, where the Market says so, goes back to the pickup.',
  })
  async idCheck(@Call() context: CallContext, @Param('id') id: string, @Body() body: unknown) {
    const deliveryId = idOf<'Delivery'>(id, 'delivery.not-found');
    const { imageId, ...check } = parsed(() => idCheckBody.parse(body));
    return answer(
      await this.recordCheck.execute(context, {
        deliveryId,
        check: {
          ...check,
          ...(imageId === undefined ? {} : { imageId: imageId as Id<'IdImage'> }),
        },
      }),
    );
  }

  @Post('deliveries/:id/id-images')
  @HttpCode(201)
  @ReadsSession()
  // Guards run before interceptors: no byte is buffered without a signed-in courier.
  @UseGuards(BearerSessionRequiredGuard)
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: MAX_ID_IMAGE_BYTES, files: 1, fields: 0, parts: 1 },
    }),
  )
  @ApiOperation({
    summary: 'Upload a photo of the ID, only where the Market keeps ID photos',
    description:
      'Multipart, one JPEG or PNG part named `photo` (at most 5 MB), at the drop-off of a ' +
      'delivery that needs a check. Answers `{ imageId }` for the check; deleted after the ' +
      "Market's retention.",
  })
  async idImage(
    @Call() context: CallContext,
    @Param('id') id: string,
    @UploadedFile() photo: { readonly buffer?: Buffer } | undefined,
  ) {
    const deliveryId = idOf<'Delivery'>(id, 'delivery.not-found');
    if (photo?.buffer === undefined) {
      throw new HttpException(
        {
          statusCode: 400,
          code: 'validation.failed',
          details: { fields: [{ path: 'photo', code: 'required' }] },
        },
        400,
      );
    }
    return answer(await this.uploadImage.execute(context, { deliveryId, bytes: photo.buffer }));
  }
}

@ApiTags('delivery')
@RoutePopulation('admin')
@Controller('delivery/admin')
export class AdminChecksController {
  constructor(
    private readonly viewChecks: ViewDeliveryChecks,
    private readonly viewImage: ViewIdImage,
  ) {}

  @Get('deliveries/:id/checks')
  @ReadsSession()
  @ApiOperation({ summary: "The delivery's return, multi-seller order and ID checks" })
  async checks(@Call() context: CallContext, @Param('id') id: string) {
    return presentChecks(
      answer(
        await this.viewChecks.execute(context, {
          deliveryId: idOf<'Delivery'>(id, 'delivery.not-found'),
        }),
      ),
    );
  }

  @Get('deliveries/:id/id-images/:imageId')
  @ReadsSession()
  @ApiOperation({ summary: 'The bytes of one ID photo of the delivery (each opening is audited)' })
  async idImage(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Param('imageId') imageId: string,
    @Res() res: Response,
  ): Promise<void> {
    const image = answer(
      await this.viewImage.execute(context, {
        deliveryId: idOf<'Delivery'>(id, 'delivery.not-found'),
        imageId: idOf<'IdImage'>(imageId, 'id-image.not-found'),
      }),
    );
    res.setHeader('Content-Type', image.mediaType);
    res.setHeader('Content-Length', String(image.bytes.length));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.status(200).end(image.bytes);
  }
}
