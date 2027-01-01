import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Param,
  Patch,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CallContext, Id } from '@mondapac-drive/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  IssuePortalApiKey,
  ListPortalApiKeys,
  RevokePortalApiKey,
  UpdateOwnMerchant,
  ViewPortalAccount,
  ViewPortalFeatures,
} from '../application/use-cases/portal-account.use-case';
import {
  ChangeTeamRole,
  InviteTeamMember,
  ListPortalTeam,
  RemoveTeamMember,
  RevokeTeamInvitation,
} from '../application/use-cases/portal-team.use-case';
import { adminClient, adminFailure } from './admin.answer';
import { portalBody, portalId, settle } from './portal.answer';
import { inviteMemberBody, keyBody, merchantPatchBody, roleBody } from './portal.schemas';

/** The signed-in store: itself, its team and its API keys (package 106). */
@ApiTags('merchant-portal')
@RoutePopulation('merchant-user')
@Controller('merchant-portal')
export class PortalAccountController {
  readonly #logger = new Logger('PortalAccountController');

  constructor(
    private readonly viewAccount: ViewPortalAccount,
    private readonly viewFeatures: ViewPortalFeatures,
    private readonly updateMerchant: UpdateOwnMerchant,
    private readonly listTeam: ListPortalTeam,
    private readonly invite: InviteTeamMember,
    private readonly revokeInvitation: RevokeTeamInvitation,
    private readonly changeRole: ChangeTeamRole,
    private readonly removeMember: RemoveTeamMember,
    private readonly listKeys: ListPortalApiKeys,
    private readonly issueKey: IssuePortalApiKey,
    private readonly revokeKey: RevokePortalApiKey,
  ) {}

  @Get('me')
  @ReadsSession()
  @ApiOperation({ summary: 'The store, my role, and the features and limits' })
  async me(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    const view = await this.viewAccount.execute(context, {});
    let outcome: object | HttpException;
    if (!view.ok) outcome = adminFailure(response, view.error);
    else {
      const settings = await this.viewFeatures.execute(context, {});
      if (!settings.ok) outcome = adminFailure(response, settings.error);
      else {
        const { merchant, role } = view.value;
        response.setHeader('Cache-Control', 'no-store');
        outcome = {
          merchant: { ...merchant, createdAt: merchant.createdAt.toString() },
          role,
          features: settings.value.features,
          limits: settings.value.limits,
        };
      }
    }
    return settle(this.#logger, 'merchant-portal.me', context, outcome);
  }

  @Patch('me/merchant')
  @ReadsSession()
  @ApiOperation({ summary: "Change the store's name or phone (owner)" })
  async update(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = portalBody(request, body, merchantPatchBody);
    let outcome: object | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.updateMerchant.execute(context, {
        name: input.name ?? null,
        contactPhone: input.contactPhone === null ? '' : (input.contactPhone ?? null),
      });
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.update-merchant', context, outcome);
  }

  @Get('team')
  @ReadsSession()
  @ApiOperation({ summary: 'Members and pending invitations (owner)' })
  async team(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    const result = await this.listTeam.execute(context, {});
    let outcome: object | HttpException;
    if (!result.ok) outcome = adminFailure(response, result.error);
    else {
      response.setHeader('Cache-Control', 'no-store');
      outcome = {
        members: result.value.members.map((m) => ({
          ...m,
          lastSignInAt: m.lastSignInAt?.toString() ?? null,
        })),
        invitations: result.value.invitations.map((i) => ({
          ...i,
          expiresAt: i.expiresAt?.toString() ?? null,
          createdAt: i.createdAt.toString(),
        })),
      };
    }
    return settle(this.#logger, 'merchant-portal.team', context, outcome);
  }

  @Post('team/invitations')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({ summary: 'Invite a person to the store (owner)' })
  async inviteTeamMember(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = portalBody(request, body, inviteMemberBody);
    const client = adminClient(request);
    let outcome: object | HttpException;
    if (input instanceof HttpException) outcome = input;
    else if (client instanceof HttpException) outcome = client;
    else {
      const result = await this.invite.execute(context, { ...input, origin: client.origin });
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.invite', context, outcome);
  }

  @Delete('team/invitations/:id')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Withdraw a pending invitation (owner)' })
  async withdraw(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') raw: string,
  ) {
    const id = portalId(raw);
    let outcome: object | HttpException;
    if (id instanceof HttpException) outcome = id;
    else {
      const result = await this.revokeInvitation.execute(context, {
        invitationId: id as Id<'Invitation'>,
      });
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.revoke-invitation', context, outcome);
  }

  @Put('team/:accountId/role')
  @ReadsSession()
  @ApiOperation({ summary: "Change a member's role (owner)" })
  async role(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('accountId') raw: string,
    @Body() body: unknown,
  ) {
    const id = portalId(raw);
    const input = portalBody(request, body, roleBody);
    let outcome: object | HttpException;
    if (id instanceof HttpException) outcome = id;
    else if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.changeRole.execute(context, {
        accountId: id as Id<'Account'>,
        role: input.role,
      });
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.change-role', context, outcome);
  }

  @Post('team/:accountId/remove')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Remove a member; their sessions end (owner)' })
  async remove(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('accountId') raw: string,
  ) {
    const id = portalId(raw);
    let outcome: object | HttpException;
    if (id instanceof HttpException) outcome = id;
    else {
      const result = await this.removeMember.execute(context, { accountId: id as Id<'Account'> });
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.remove-member', context, outcome);
  }

  @Get('keys')
  @ReadsSession()
  @ApiOperation({ summary: "The store's live API keys, never a secret (owner)" })
  async keys(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    const result = await this.listKeys.execute(context, {});
    const outcome = result.ok
      ? {
          items: result.value.items.map((k) => ({
            ...k,
            createdAt: k.createdAt.toString(),
            lastSeenAt: k.lastSeenAt.toString(),
            expiresAt: k.expiresAt.toString(),
          })),
        }
      : adminFailure(response, result.error);
    return settle<object>(this.#logger, 'merchant-portal.keys', context, outcome);
  }

  @Post('keys')
  @HttpCode(201)
  @ReadsSession()
  @ApiOperation({ summary: 'Issue an API key; the secret is shown once (owner)' })
  async createKey(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    const input = portalBody(request, body, keyBody);
    let outcome: object | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.issueKey.execute(context, input);
      response.setHeader('Cache-Control', 'no-store');
      outcome = result.ok
        ? { ...result.value, expiresAt: result.value.expiresAt.toString() }
        : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.issue-key', context, outcome);
  }

  @Post('keys/:id/revoke')
  @HttpCode(200)
  @ReadsSession()
  @ApiOperation({ summary: 'Revoke an API key of the store (owner)' })
  async revoke(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('id') raw: string,
  ) {
    const id = portalId(raw);
    let outcome: object | HttpException;
    if (id instanceof HttpException) outcome = id;
    else {
      const result = await this.revokeKey.execute(context, { keyId: id as Id<'Session'> });
      outcome = result.ok ? result.value : adminFailure(response, result.error);
    }
    return settle(this.#logger, 'merchant-portal.revoke-key', context, outcome);
  }
}
