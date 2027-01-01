import type { Provider } from '@nestjs/common';
import type { Clock } from '@mondapac-drive/shared-kernel';
import { USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { CLOCK } from '../../../platform/clock/clock.module';
import { registerSubscriptionsFrom } from '../../../platform/events/event-subscriptions';
import { OUTBOX_WRITER, type OutboxWriter } from '../../../platform/events/outbox-writer';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { DeliveryOrderGroupView } from '../../delivery';
import {
  COURIER_AVAILABILITY,
  DISPATCH_JOB_REPOSITORY,
  type CourierAvailability,
  type DispatchJobRepository,
} from '../application/ports';
import {
  KeepOrderTogether,
  ORDER_GROUPS,
  type OrderGroups,
} from '../application/use-cases/keep-order-together.use-case';
import { orderTogetherSubscriptions } from '../presentation/subscribers/order-together.subscriptions';
import { DeliveryOrderGroups } from './delivery-order-groups';

/** Multi-seller orders kept with one courier (package 102). */
export const orderTogetherProviders: Provider[] = [
  {
    provide: ORDER_GROUPS,
    inject: [DeliveryOrderGroupView],
    useFactory: (view: DeliveryOrderGroupView) => new DeliveryOrderGroups(view),
  },
  {
    provide: KeepOrderTogether,
    inject: [
      USE_CASE_GATE,
      DISPATCH_JOB_REPOSITORY,
      ORDER_GROUPS,
      COURIER_AVAILABILITY,
      OUTBOX_WRITER,
      UNIT_OF_WORK,
      CLOCK,
    ],
    useFactory: (
      gate: UseCaseGate,
      jobs: DispatchJobRepository,
      groups: OrderGroups,
      couriers: CourierAvailability,
      outbox: OutboxWriter,
      unitOfWork: UnitOfWork,
      clock: Clock,
    ) => new KeepOrderTogether(gate, { jobs, groups, couriers, outbox, unitOfWork, clock }),
  },
  registerSubscriptionsFrom('dispatch', [KeepOrderTogether], orderTogetherSubscriptions),
];
