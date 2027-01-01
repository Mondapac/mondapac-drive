import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  CancelCampaign,
  CreateCampaign,
  DecideCampaign,
  GetCampaign,
  ListAwards,
  ListCampaigns,
} from '../application/use-cases/campaigns-admin.use-case';
import { MyIncentives, ViewDemandMap } from '../application/use-cases/courier.use-case';
import { ViewCostReport, ViewTierOverview } from '../application/use-cases/report.use-case';
import type * as Wire from '../contracts/http';
import { answer, campaignId, cursorId, parsed } from './incentives-http';
import {
  awardBody,
  campaignBody,
  courierBody,
  demandBody,
  moneyBody,
  newCampaignInput,
} from './incentives-presenter';
import { listQuery, newCampaignBody, noteBody, pageQuery, reportQuery } from './incentives.schemas';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

/**
 * The panel's courier incentives (handoff 98; the admin session cookie): campaigns (created by
 * one admin, approved by another), their awards, the cost report and the tiers. Reads are
 * `no-store`.
 */
@ApiTags('incentives')
@RoutePopulation('admin')
@Controller('incentives/admin')
export class AdminIncentivesController {
  constructor(
    private readonly listCampaigns: ListCampaigns,
    private readonly getCampaign: GetCampaign,
    private readonly createCampaign: CreateCampaign,
    private readonly decideCampaign: DecideCampaign,
    private readonly cancelCampaign: CancelCampaign,
    private readonly listAwards: ListAwards,
    private readonly costReport: ViewCostReport,
    private readonly tierOverview: ViewTierOverview,
  ) {}

  @Get('campaigns')
  @ReadsSession()
  @ApiOperation({ summary: 'The campaigns, newest first, optionally of one status' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  async campaigns(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.CampaignList> {
    const input = parsed(() => listQuery.parse(query));
    const after = cursorId(input.cursor);
    const page = await answer(() =>
      this.listCampaigns.execute(context, {
        limit: input.limit,
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(after === undefined ? {} : { after: after as never }),
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return {
      state: page.state,
      currency: page.currency,
      campaigns: page.campaigns.map(campaignBody),
      nextCursor: page.nextCursor,
    };
  }

  @Post('campaigns')
  @HttpCode(201)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Create a campaign, pending a second admin (audited)',
    description:
      'Checked against Settings > Incentives (kinds switched on, amounts, counts, budget, length). ' +
      '409 incentives.off while the section is off.',
  })
  async create(@Call() context: CallContext, @Body() body: unknown): Promise<Wire.Campaign> {
    const input = newCampaignInput(parsed(() => newCampaignBody.parse(body)));
    return campaignBody(await answer(() => this.createCampaign.execute(context, input)));
  }

  @Get('campaigns/:campaignId')
  @ReadsSession()
  @ApiOperation({ summary: 'One campaign, with what it has spent' })
  async campaign(
    @Call() context: CallContext,
    @Param('campaignId') raw: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.Campaign> {
    const id = campaignId(raw);
    const view = await answer(() => this.getCampaign.execute(context, { campaignId: id }));
    res.setHeader('Cache-Control', 'no-store');
    return campaignBody(view);
  }

  @Post('campaigns/:campaignId/approve')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Approve a pending campaign (another admin than its creator; audited)',
    description: '403 incentives.campaign.same-admin for the creator.',
  })
  async approve(
    @Call() context: CallContext,
    @Param('campaignId') raw: string,
    @Body() body: unknown,
  ): Promise<Wire.Campaign> {
    const id = campaignId(raw);
    const { note } = parsed(() => noteBody.parse(body ?? {}));
    return campaignBody(
      await answer(() =>
        this.decideCampaign.execute(context, {
          campaignId: id,
          approve: true,
          ...(note === undefined ? {} : { note }),
        }),
      ),
    );
  }

  @Post('campaigns/:campaignId/reject')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Reject a pending campaign (another admin than its creator; audited)' })
  async reject(
    @Call() context: CallContext,
    @Param('campaignId') raw: string,
    @Body() body: unknown,
  ): Promise<Wire.Campaign> {
    const id = campaignId(raw);
    const { note } = parsed(() => noteBody.parse(body ?? {}));
    return campaignBody(
      await answer(() =>
        this.decideCampaign.execute(context, {
          campaignId: id,
          approve: false,
          ...(note === undefined ? {} : { note }),
        }),
      ),
    );
  }

  @Post('campaigns/:campaignId/cancel')
  @HttpCode(200)
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({ summary: 'Cancel a pending, scheduled or active campaign (audited)' })
  async cancel(
    @Call() context: CallContext,
    @Param('campaignId') raw: string,
    @Body() body: unknown,
  ): Promise<Wire.Campaign> {
    const id = campaignId(raw);
    const { note } = parsed(() => noteBody.parse(body ?? {}));
    return campaignBody(
      await answer(() =>
        this.cancelCampaign.execute(context, {
          campaignId: id,
          ...(note === undefined ? {} : { note }),
        }),
      ),
    );
  }

  @Get('campaigns/:campaignId/awards')
  @ReadsSession()
  @ApiOperation({ summary: "A campaign's awards, newest first" })
  async awards(
    @Call() context: CallContext,
    @Param('campaignId') raw: string,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.AwardList> {
    const id = campaignId(raw);
    const input = parsed(() => pageQuery.parse(query));
    const after = cursorId(input.cursor);
    const page = await answer(() =>
      this.listAwards.execute(context, {
        campaignId: id,
        limit: input.limit,
        ...(after === undefined ? {} : { after }),
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return { awards: page.awards.map(awardBody), nextCursor: page.nextCursor };
  }

  @Get('report')
  @ReadsSession()
  @ApiOperation({ summary: 'What incentives cost: granted and shadow, by campaign and by day' })
  async report(
    @Call() context: CallContext,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.CostReport> {
    const input = parsed(() => reportQuery.parse(query));
    const view = await answer(() =>
      this.costReport.execute(context, {
        ...(input.from === undefined ? {} : { from: input.from }),
        ...(input.to === undefined ? {} : { to: input.to }),
      }),
    );
    res.setHeader('Cache-Control', 'no-store');
    return {
      from: view.from,
      to: view.to,
      currency: view.currency,
      granted: moneyBody(view.granted),
      shadow: moneyBody(view.shadow),
      monthlyBudget: moneyBody(view.monthlyBudget),
      monthUsed: moneyBody(view.monthUsed),
      byCampaign: view.byCampaign.map((row) => ({
        ...row,
        granted: moneyBody(row.granted),
        shadow: moneyBody(row.shadow),
      })),
      byDay: view.byDay.map((row) => ({
        date: row.date,
        granted: moneyBody(row.granted),
        shadow: moneyBody(row.shadow),
      })),
    };
  }

  @Get('tiers')
  @ReadsSession()
  @ApiOperation({ summary: 'How many couriers are at each tier now' })
  async tiers(
    @Call() context: CallContext,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.TierOverview> {
    const view = await answer(() => this.tierOverview.execute(context, {}));
    res.setHeader('Cache-Control', 'no-store');
    return view;
  }
}

/**
 * The courier app's incentives (handoff 98; the courier's bearer session): the courier's tier,
 * campaigns and progress, and the live demand map. `offered` false unless incentives is on.
 */
@ApiTags('incentives')
@RoutePopulation('courier')
@Controller('incentives/courier')
export class CourierIncentivesController {
  constructor(
    private readonly myIncentives: MyIncentives,
    private readonly demandMap: ViewDemandMap,
  ) {}

  @Get('me')
  @ReadsSession()
  @ApiOperation({ summary: "The signed-in courier's tier, campaigns and progress" })
  async me(
    @Call() context: CallContext,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.CourierIncentives> {
    const view = await answer(() => this.myIncentives.execute(context, {}));
    res.setHeader('Cache-Control', 'no-store');
    return courierBody(view);
  }

  @Get('demand')
  @ReadsSession()
  @ApiOperation({ summary: 'The live demand map: busy, steady or quiet areas, and bonus areas' })
  async demand(
    @Call() context: CallContext,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Wire.DemandMap> {
    const view = await answer(() => this.demandMap.execute(context, {}));
    res.setHeader('Cache-Control', 'no-store');
    return demandBody(view);
  }
}
