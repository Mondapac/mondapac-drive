import { Body, Controller, Get, HttpException, Param, Put } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { parseId, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { ZodError } from 'zod';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ListKeyProfiles, SetKeyProfile } from '../application/use-cases/key-profiles.use-case';
import type { KeyProfile } from '../domain/key-profile';
import { profileBody } from './v1.schemas';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'api-key.unknown': 404,
  ...ACCESS_DENIED_STATUS,
});

function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

function answer<T>(
  result: Result<T, { readonly code: string; readonly fields?: readonly object[] }>,
): T {
  if (result.ok) return result.value;
  const { code, fields } = result.error;
  throw fail(STATUS[code] ?? 422, code, fields === undefined ? undefined : { fields });
}

function idOf(raw: string, code: string): string {
  const id = parseId(raw.toLowerCase());
  if (!id.ok) throw fail(404, code);
  return id.value;
}

const presentProfile = (profile: KeyProfile) => ({
  keyId: profile.keyId,
  merchantId: profile.merchantId,
  scopes: profile.scopes,
  requestsPerMinute: profile.requestsPerMinute,
  updatedBy: profile.updatedBy,
  updatedAt: profile.updatedAt.toString(),
});

/**
 * The admin panel's side of the public API keys (package 104; the admin session cookie, a PUT
 * needs the CSRF token): the scopes and request limit of each of a merchant's keys. Reading
 * needs `identity.merchant.view`; setting needs the protected `identity.merchant-api-key.issue`
 * and is audited. A key that is not listed holds every scope at the Market's default limit.
 */
@ApiTags('merchant-api')
@RoutePopulation('admin')
@Controller('merchant-api/admin/merchants/:merchantId/keys')
export class AdminKeyProfilesController {
  constructor(
    private readonly listProfiles: ListKeyProfiles,
    private readonly setProfile: SetKeyProfile,
  ) {}

  @Get()
  @ReadsSession()
  @ApiOperation({ summary: "The scopes and limits set on a merchant's API keys" })
  async index(@Call() context: CallContext, @Param('merchantId') merchantId: string) {
    const merchant = idOf(merchantId, 'merchant.unknown');
    const profiles = answer(await this.listProfiles.execute(context, { merchantId: merchant }));
    return { items: profiles.map(presentProfile) };
  }

  @Put(':keyId/profile')
  @ReadsSession()
  @ApiHeader(CSRF)
  @ApiOperation({
    summary: 'Set the scopes and request limit of one API key (audited)',
    description: '`requestsPerMinute` null: the Market default; at most the Market highest.',
  })
  async set(
    @Call() context: CallContext,
    @Param('merchantId') merchantId: string,
    @Param('keyId') keyId: string,
    @Body() body: unknown,
  ) {
    const merchant = idOf(merchantId, 'merchant.unknown');
    const key = idOf(keyId, 'api-key.unknown');
    let input;
    try {
      input = profileBody.parse(body);
    } catch (error) {
      if (error instanceof ZodError) {
        throw fail(400, 'validation.failed', {
          fields: error.issues.slice(0, 10).map((issue) => ({
            path: issue.path.join('.'),
            code: issue.code,
          })),
        });
      }
      throw error;
    }
    return presentProfile(
      answer(
        await this.setProfile.execute(context, {
          merchantId: merchant,
          keyId: key,
          scopes: input.scopes,
          requestsPerMinute: input.requestsPerMinute,
        }),
      ),
    );
  }
}
