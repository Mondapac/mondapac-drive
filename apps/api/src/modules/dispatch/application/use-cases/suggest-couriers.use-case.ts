import { err, ok, parseId, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { JOB_ASSIGN } from '../../contracts/permissions';
import { suggestCouriers, type CourierSuggestion } from '../../domain/board';
import { isAdmin } from '../callers';
import { accessDenied, jobNotFound, type DispatchFailure } from '../failure';
import type {
  CourierAvailability,
  CourierProximity,
  DispatchJobRepository,
  DispatchSettingsProvider,
} from '../ports';

/** Couriers suggested for one delivery. */
export const SUGGESTION_LIMIT = 5;

export interface SuggestCouriersInput {
  /** The delivery's id as the route received it: checked here. */
  readonly deliveryId: string;
}

export interface SuggestCouriersDependencies {
  readonly jobs: DispatchJobRepository;
  readonly availability: CourierAvailability;
  readonly proximity: CourierProximity;
  readonly settings: DispatchSettingsProvider;
  readonly unitOfWork: UnitOfWork;
}

/**
 * The nearest couriers who can take a delivery now, for a dispatcher about to assign it
 * (handoff 63): available in fleet, near the pickup in tracking, able to carry the parcel.
 * Each with its vehicle, cold box, distance and idle time; never a position. Empty once the
 * job is collected or cancelled. Rule `permissions [dispatch.job.assign]`, admins only.
 */
export class SuggestCouriers extends UseCase<
  SuggestCouriersInput,
  readonly CourierSuggestion[],
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.suggest-couriers',
    rule: { kind: 'permissions', allOf: [JOB_ASSIGN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SuggestCouriersDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SuggestCouriersInput,
  ): Promise<Result<readonly CourierSuggestion[], DispatchFailure>> {
    if (!isAdmin(context)) return err(accessDenied());
    const deliveryId = parseId<'Delivery'>(input.deliveryId);
    if (!deliveryId.ok) return err(jobNotFound());
    const { jobs, availability, proximity, settings, unitOfWork } = this.deps;
    const { market } = context;
    const read = await unitOfWork.run(
      market,
      async () => ok(await jobs.findByDelivery(market, deliveryId.value)),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const job = read.value;
    if (job === undefined) return err(jobNotFound());
    if (job.status === 'COLLECTED' || job.status === 'CANCELLED') return ok([]);
    const { searchRadiusMetres, candidateLimit, preferEmployed } = settings.get(market.marketId);
    const [available, nearby] = await Promise.all([
      availability.findEligibleCouriers(context, job.requirements),
      // Over-fetched as the offers' own search is: busy couriers' positions may come first.
      proximity.nearestCouriers(context, job.requirements.pickup, {
        radiusMetres: searchRadiusMetres,
        limit: candidateLimit * 3,
      }),
    ]);
    return ok(
      suggestCouriers(job, available, nearby, {
        searchRadiusMetres,
        limit: SUGGESTION_LIMIT,
        preferEmployed,
      }),
    );
  }
}
