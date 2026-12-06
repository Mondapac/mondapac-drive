import { err, ok } from '@mondapac-drive/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac-drive/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { ContactEmailOf } from '../application/use-cases/contact-email-of.use-case';
import type { CourierFirstNameOf } from '../application/use-cases/courier-first-name-of.use-case';
import type { DescribeActor } from '../application/use-cases/describe-actor.use-case';
import type { IsActiveCourier } from '../application/use-cases/is-active-courier.use-case';
import type { LiveSessionsOf } from '../application/use-cases/live-sessions-of.use-case';
import type { ActorDescription, IdentityFacade } from '../contracts/identity.facade';

/** The use cases behind the facade, one per method. */
export interface IdentityFacadeUseCases {
  readonly describeActor: DescribeActor;
  readonly contactEmailOf: ContactEmailOf;
  readonly isActiveCourier: IsActiveCourier;
  readonly liveSessionsOf: LiveSessionsOf;
  readonly courierFirstNameOf: CourierFirstNameOf;
}

/**
 * The implementation of {@link IdentityFacade} (identity design 8.1): each method passes the
 * caller's `CallContext` unchanged to one use case through `execute`, so the gate runs, and
 * returns ids and codes only: the name and the email of the HTTP summary are dropped here.
 */
export class IdentityFacadeImplementation implements IdentityFacade {
  constructor(private readonly useCases: IdentityFacadeUseCases) {}

  async describeActor(context: CallContext): Promise<Result<ActorDescription, AccessDenied>> {
    const result = await this.useCases.describeActor.execute(context, {});
    // A summary that vanished under a concurrent revocation is `access.denied`, as the gate's.
    if (!result.ok) return err(result.error);
    const summary = result.value;
    return ok({
      accountId: summary.accountId,
      population: summary.population,
      merchantId: summary.merchantId,
      roleId: summary.roleId,
      permissionKeys: summary.permissionKeys,
      merchantState: summary.merchantState,
      secondFactorActive: summary.secondFactorActive,
    });
  }

  contactEmailOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<string | null, AccessDenied>> {
    return this.useCases.contactEmailOf.execute(context, { accountId });
  }

  isActiveCourier(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<boolean, AccessDenied>> {
    return this.useCases.isActiveCourier.execute(context, { accountId });
  }

  liveSessionsOf(
    context: CallContext,
    accountId: Id<'Account'>,
    sessionIds: readonly string[],
  ): Promise<
    Result<ReadonlySet<string>, AccessDenied | { readonly code: 'identity.unavailable' }>
  > {
    return this.useCases.liveSessionsOf.execute(context, { accountId, sessionIds });
  }

  courierFirstNameOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<string | null, AccessDenied>> {
    return this.useCases.courierFirstNameOf.execute(context, { accountId });
  }
}
