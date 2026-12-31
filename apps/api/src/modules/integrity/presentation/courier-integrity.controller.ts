import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { MyIntegrity, ReportDevice } from '../application/use-cases/device.use-case';
import type * as Wire from '../contracts/http';
import { answer, deviceBody, parsed } from './integrity-http';

/**
 * The courier app's side of integrity (handoff 99): it reports its install, mock-location
 * readings and the root/jailbreak hint, and learns whether deliveries must be proved with a
 * photo. The courier is always the session's account.
 */
@ApiTags('integrity')
@RoutePopulation('courier')
@Controller('integrity/courier')
export class CourierIntegrityController {
  constructor(
    private readonly reportDevice: ReportDevice,
    private readonly myIntegrity: MyIntegrity,
  ) {}

  @Post('device')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: "Report the app's install, mock-location readings and root/jailbreak hint",
    description:
      '`installId` the random UUID the app keeps (stored only as a keyed hash); `mockReadings` ' +
      '0 to 10000 since the last report; `tampered` the root/jailbreak hint. Never penalises.',
  })
  async device(
    @Call() context: CallContext,
    @Body() body: unknown,
  ): Promise<Wire.CourierIntegrity> {
    const input = parsed(() => deviceBody.parse(body));
    return answer(await this.reportDevice.execute(context, input));
  }

  @Get('me')
  @ReadsSession()
  @ApiOperation({ summary: 'Whether the signed-in courier must prove deliveries with a photo' })
  async me(@Call() context: CallContext): Promise<Wire.CourierIntegrity> {
    return answer(await this.myIntegrity.execute(context, {}));
  }
}
