import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  ApprovePriceChange,
  ChangeDispatchRules,
  ChangeOperationsSettings,
  ListSettingChanges,
  ProposePriceChange,
  RejectPriceChange,
  ViewSettingsSection,
  WithdrawDispatchChange,
  WithdrawOperationsChange,
  WithdrawPriceChange,
} from '../application/use-cases/settings.use-case';
import { ViewAiStatus } from '../application/use-cases/view-ai-status.use-case';
import type * as Wire from '../contracts/http';
import {
  answer,
  changeBody,
  changesQuery,
  decideBody,
  defined,
  pageBody,
  parsed,
  pathId,
  proposeBody,
} from './settings-http';

/**
 * The operations panel's settings pages (the admin cookie session, CSRF on unsafe methods):
 * Market settings changed at run time over the files' defaults (package 69). Reads need
 * `settings.market.view`; each category's writes name their own key (pricing and operations
 * protected; a price change needs a second admin with `settings.pricing.approve`). Audited.
 */
@ApiTags('settings')
@RoutePopulation('admin')
@Controller('settings/admin')
export class AdminSettingsController {
  constructor(
    private readonly viewSection: ViewSettingsSection,
    private readonly listChanges: ListSettingChanges,
    private readonly proposePrice: ProposePriceChange,
    private readonly changeDispatch: ChangeDispatchRules,
    private readonly changeOperations: ChangeOperationsSettings,
    private readonly approvePrice: ApprovePriceChange,
    private readonly rejectPrice: RejectPriceChange,
    private readonly withdrawPrice: WithdrawPriceChange,
    private readonly withdrawDispatch: WithdrawDispatchChange,
    private readonly withdrawOperations: WithdrawOperationsChange,
    private readonly viewAiStatus: ViewAiStatus,
  ) {}

  @Get('sections/:section')
  @ReadsSession()
  @ApiOperation({ summary: 'One settings page: values in force, defaults, changes' })
  async section(
    @Call() context: CallContext,
    @Param('section') section: string,
  ): Promise<Wire.SectionPage> {
    return pageBody(answer(await this.viewSection.execute(context, { section })));
  }

  @Get('ai/status')
  @ReadsSession()
  @ApiOperation({
    summary: 'Settings > AI: kill switch, keys set or not, model readiness, capabilities, spend',
    description:
      'Numbers and codes only (handoff 84): never a key, a prompt or an answer. Spend is in US ' +
      'micro-dollars for the Market day and month (held reservations included).',
  })
  async aiStatus(@Call() context: CallContext): Promise<Wire.AiStatus> {
    return answer(await this.viewAiStatus.execute(context, {}));
  }

  @Get('changes')
  @ReadsSession()
  @ApiOperation({ summary: 'The newest setting changes, or those of one status' })
  async changes(@Call() context: CallContext, @Query() query: unknown): Promise<Wire.ChangeList> {
    const input = parsed(() => changesQuery.parse(query));
    const items = answer(await this.listChanges.execute(context, defined(input)));
    return { items: items.map(changeBody) };
  }

  @Post('pricing/changes')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({ summary: 'Propose a rate card change; a second admin approves it (audited)' })
  async proposePricing(
    @Call() context: CallContext,
    @Body() body: unknown,
  ): Promise<Wire.SettingChange> {
    const input = parsed(() => proposeBody.parse(body));
    return changeBody(answer(await this.proposePrice.execute(context, defined(input))));
  }

  @Post('dispatch/changes')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({ summary: 'Change the dispatch rules from now or a later time (audited)' })
  async proposeDispatch(
    @Call() context: CallContext,
    @Body() body: unknown,
  ): Promise<Wire.SettingChange> {
    const input = parsed(() => proposeBody.parse(body));
    return changeBody(answer(await this.changeDispatch.execute(context, defined(input))));
  }

  @Post('operations/changes')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({
    summary: 'Change service levels, hours, recipient texts or service areas (audited)',
  })
  async proposeOperations(
    @Call() context: CallContext,
    @Body() body: unknown,
  ): Promise<Wire.SettingChange> {
    const input = parsed(() => proposeBody.parse(body));
    return changeBody(answer(await this.changeOperations.execute(context, defined(input))));
  }

  @Post('pricing/changes/:changeId/approve')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: "Approve another admin's pending price change (audited)" })
  async approve(
    @Call() context: CallContext,
    @Param('changeId') changeId: string,
    @Body() body: unknown,
  ): Promise<Wire.SettingChange> {
    const id = pathId(changeId);
    const input = parsed(() => decideBody.parse(body ?? {}));
    return changeBody(
      answer(await this.approvePrice.execute(context, { changeId: id, ...defined(input) })),
    );
  }

  @Post('pricing/changes/:changeId/reject')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Reject a pending price change (audited)' })
  async reject(
    @Call() context: CallContext,
    @Param('changeId') changeId: string,
    @Body() body: unknown,
  ): Promise<Wire.SettingChange> {
    const id = pathId(changeId);
    const input = parsed(() => decideBody.parse(body ?? {}));
    return changeBody(
      answer(await this.rejectPrice.execute(context, { changeId: id, ...defined(input) })),
    );
  }

  @Post('operations/changes/:changeId/approve')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: "Approve another admin's pending recipient text change (audited)" })
  async approveOperations(
    @Call() context: CallContext,
    @Param('changeId') changeId: string,
    @Body() body: unknown,
  ): Promise<Wire.SettingChange> {
    const id = pathId(changeId);
    const input = parsed(() => decideBody.parse(body ?? {}));
    return changeBody(
      answer(
        await this.approvePrice.execute(context, {
          changeId: id,
          ...defined(input),
          category: 'operations',
        }),
      ),
    );
  }

  @Post('operations/changes/:changeId/reject')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: "Reject another admin's pending recipient text change (audited)" })
  async rejectOperations(
    @Call() context: CallContext,
    @Param('changeId') changeId: string,
    @Body() body: unknown,
  ): Promise<Wire.SettingChange> {
    const id = pathId(changeId);
    const input = parsed(() => decideBody.parse(body ?? {}));
    return changeBody(
      answer(
        await this.rejectPrice.execute(context, {
          changeId: id,
          ...defined(input),
          category: 'operations',
        }),
      ),
    );
  }

  @Post('dispatch/changes/:changeId/approve')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({
    summary: "Approve another admin's pending cold-chain dispatch change (audited)",
  })
  async approveDispatch(
    @Call() context: CallContext,
    @Param('changeId') changeId: string,
    @Body() body: unknown,
  ): Promise<Wire.SettingChange> {
    const id = pathId(changeId);
    const input = parsed(() => decideBody.parse(body ?? {}));
    return changeBody(
      answer(
        await this.approvePrice.execute(context, {
          changeId: id,
          ...defined(input),
          category: 'dispatch',
        }),
      ),
    );
  }

  @Post('dispatch/changes/:changeId/reject')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: "Reject another admin's pending cold-chain dispatch change (audited)" })
  async rejectDispatch(
    @Call() context: CallContext,
    @Param('changeId') changeId: string,
    @Body() body: unknown,
  ): Promise<Wire.SettingChange> {
    const id = pathId(changeId);
    const input = parsed(() => decideBody.parse(body ?? {}));
    return changeBody(
      answer(
        await this.rejectPrice.execute(context, {
          changeId: id,
          ...defined(input),
          category: 'dispatch',
        }),
      ),
    );
  }

  @Post('pricing/changes/:changeId/withdraw')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Withdraw a price change that has not started (audited)' })
  async withdrawPricing(
    @Call() context: CallContext,
    @Param('changeId') changeId: string,
    @Body() body: unknown,
  ): Promise<Wire.SettingChange> {
    const id = pathId(changeId);
    const input = parsed(() => decideBody.parse(body ?? {}));
    return changeBody(
      answer(await this.withdrawPrice.execute(context, { changeId: id, ...defined(input) })),
    );
  }

  @Post('dispatch/changes/:changeId/withdraw')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Withdraw a dispatch rules change that has not started (audited)' })
  async withdrawDispatchChange(
    @Call() context: CallContext,
    @Param('changeId') changeId: string,
    @Body() body: unknown,
  ): Promise<Wire.SettingChange> {
    const id = pathId(changeId);
    const input = parsed(() => decideBody.parse(body ?? {}));
    return changeBody(
      answer(await this.withdrawDispatch.execute(context, { changeId: id, ...defined(input) })),
    );
  }

  @Post('operations/changes/:changeId/withdraw')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Withdraw an operations change that has not started (audited)' })
  async withdrawOperationsChange(
    @Call() context: CallContext,
    @Param('changeId') changeId: string,
    @Body() body: unknown,
  ): Promise<Wire.SettingChange> {
    const id = pathId(changeId);
    const input = parsed(() => decideBody.parse(body ?? {}));
    return changeBody(
      answer(await this.withdrawOperations.execute(context, { changeId: id, ...defined(input) })),
    );
  }
}
