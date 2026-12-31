import {
  err,
  ok,
  parseId,
  type CallContext,
  type Clock,
  type Id,
  type Result,
} from '@mondapac-drive/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { JOB_ASSIGN } from '../../contracts/permissions';
import { jobRescuedAudit, statusCode } from '../../domain/audit-actions';
import type { VehicleType } from '../../domain/courier';
import { assignManually } from '../../domain/dispatch-job';
import { isAdmin } from '../callers';
import { accessDenied, jobNotFound, refusingBrokenRules, type DispatchFailure } from '../failure';
import type { CourierAccounts, DispatchJobRepository } from '../ports';
import type { EtaWatchMetrics, EtaWatchRepository } from './rescue-ports';
import { notRescuable } from './rescue-view.use-case';

export interface RescueDeliveryInput {
  /** The ids as the route received them: checked here. */
  readonly deliveryId: string;
  readonly courierId: string;
  readonly vehicle: VehicleType;
}

export interface RescueDeliveryDependencies {
  readonly jobs: DispatchJobRepository;
  readonly watch: EtaWatchRepository;
  readonly couriers: CourierAccounts;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly metrics?: EtaWatchMetrics;
}

const courierNotActive = (): DispatchFailure => ({
  code: 'dispatch.courier-not-active',
  message: 'The courier is not an active courier of this Market',
});

const notPossible = (): DispatchFailure => ({
  code: 'dispatch.rescue-not-possible',
  message: 'The parcel is with its courier or the delivery is over: it can no longer be moved',
});

/**
 * A dispatcher rescues a delivery (handoff 96): moves it, before pickup, to another courier in
 * one click. Like an assignment by hand (offers out are withdrawn, the courier who had it is
 * told through `dispatch.courier-assigned`), audited as `dispatch.job.rescued`, and recorded on
 * the delivery's watch so automatic rescue never undoes it. The courier must be an active
 * courier of the Market. Rule `permissions [dispatch.job.assign]`, admins only.
 */
export class RescueDelivery extends UseCase<
  RescueDeliveryInput,
  { readonly deliveryId: Id<'Delivery'>; readonly courierId: Id<'Courier'> },
  DispatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dispatch.rescue-delivery',
    rule: { kind: 'permissions', allOf: [JOB_ASSIGN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RescueDeliveryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RescueDeliveryInput,
  ): Promise<
    Result<
      { readonly deliveryId: Id<'Delivery'>; readonly courierId: Id<'Courier'> },
      DispatchFailure
    >
  > {
    if (!isAdmin(context)) return err(accessDenied());
    const deliveryId = parseId<'Delivery'>(input.deliveryId);
    if (!deliveryId.ok) return err(jobNotFound());
    const courierId = parseId<'Courier'>(input.courierId);
    if (!courierId.ok) return err(courierNotActive());
    const { jobs, watch, couriers, outbox, audit, unitOfWork, clock } = this.deps;
    const active = await couriers.isActive(context, courierId.value);
    if (active === undefined) return err(accessDenied());
    if (!active) return err(courierNotActive());
    const { market } = context;
    const result = await unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const job = await jobs.findByDelivery(market, deliveryId.value);
        if (job === undefined) return err(jobNotFound());
        if (notRescuable(job) !== null) return err(notPossible());
        await jobs.lockCouriers(market, [courierId.value]);
        const now = clock.now();
        const change = assignManually(job, courierId.value, input.vehicle, now);
        await jobs.update(market, change.job);
        await outbox.append(context, change.events);
        await audit.record(
          context,
          jobRescuedAudit.entry(job.id, {
            before: {
              status: statusCode(job.status),
              courierId: (job.assignment?.courierId as Id | undefined) ?? null,
            },
            after: {
              status: statusCode(change.job.status),
              courierId: courierId.value,
              vehicle: input.vehicle,
              automatic: false,
              gainMinutes: null,
            },
          }),
        );
        const record = (await watch.find(market, [deliveryId.value])).get(deliveryId.value);
        if (record !== undefined) {
          await watch.save(market, [
            {
              ...record,
              courierId: courierId.value,
              phase: 'to-pickup',
              shadowRescue: null,
              lastRescue: { courierId: courierId.value, at: now, method: 'manual' },
            },
          ]);
        }
        return ok({ deliveryId: deliveryId.value, courierId: courierId.value });
      }),
    );
    if (result.ok) this.deps.metrics?.rescued(market.marketId, 'manual');
    return result;
  }
}
