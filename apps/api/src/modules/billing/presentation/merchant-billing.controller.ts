import { RequiresApiScope } from '../../../platform/api-key-policy';
import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ListMerchantFeeLines } from '../application/use-cases/merchant-fee-lines.use-case';
import { deliveryTotalBody, merchantFeeLineBody } from '../domain/fee-lines';
import { answer, parsed } from './billing-http';
import { DEFAULT_MERCHANT_LINE_PAGE, merchantFeeLinesQuery } from './billing.schemas';

/**
 * The merchant's fee lines (package 109), with its API key (`Authorization: Bearer <key>`,
 * `x-market-id`). Drive computes every delivery cost; the merchant learns each one from the
 * `delivery.fee-line-recorded` webhook and can read them all here: to show a delivery's charges,
 * or to reconcile and catch up after a missed call.
 */
@ApiTags('billing')
@ApiBearerAuth()
@RoutePopulation('merchant')
@Controller('billing')
export class MerchantBillingController {
  constructor(private readonly listLines: ListMerchantFeeLines) {}

  @Get('fee-lines')
  @RequiresApiScope('deliveries:read')
  @ReadsSession()
  @ApiOperation({
    summary: "The merchant's fee lines, in the order Drive recorded them",
    description:
      'Kinds: delivery-fee, waiting-fee, cancellation-fee, credit (negative). Amounts are ' +
      'minor units as text, tax inside the amount. Naming one delivery (deliveryId or ' +
      'externalReference) also answers its deliveryTotal. Page with `after` = `next`.',
  })
  @ApiQuery({ name: 'deliveryId', required: false })
  @ApiQuery({ name: 'externalReference', required: false })
  @ApiQuery({ name: 'recordedFrom', required: false, description: 'ISO 8601 with offset' })
  @ApiQuery({ name: 'after', required: false })
  @ApiQuery({ name: 'limit', required: false, description: '1..200, default 100' })
  async list(@Call() context: CallContext, @Query() query: unknown) {
    const input = parsed(() => merchantFeeLinesQuery.parse(query));
    const page = answer(
      await this.listLines.execute(context, {
        ...(input.deliveryId === undefined ? {} : { deliveryId: input.deliveryId }),
        ...(input.externalReference === undefined
          ? {}
          : { externalReference: input.externalReference }),
        ...(input.recordedFrom === undefined ? {} : { recordedFrom: input.recordedFrom }),
        ...(input.after === undefined ? {} : { after: input.after }),
        limit: input.limit ?? DEFAULT_MERCHANT_LINE_PAGE,
      }),
    );
    return {
      lines: page.lines.map(merchantFeeLineBody),
      next: page.next,
      ...(page.deliveryTotal === undefined
        ? {}
        : {
            deliveryTotal:
              page.deliveryTotal === null ? null : deliveryTotalBody(page.deliveryTotal),
          }),
    };
  }
}
