import { Module, type FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { OUTBOX_WRITER, type OutboxWriter } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { AgentsModule } from '../agents';
import { DeliveryModule } from '../delivery';
import { FleetModule } from '../fleet';
import { ForecastingModule } from '../forecasting';
import { PayoutsModule } from '../payouts';
import type { IncentivesDependencies } from './application/dependencies';
import {
  AWARD_STORE,
  CAMPAIGN_REPOSITORY,
  FACT_STORE,
  INCENTIVES_SETTINGS,
  OUTSIDE_READS,
  TIER_STORE,
  type AwardStore,
  type CampaignRepository,
  type FactStore,
  type IncentivesSettingsProvider,
  type OutsideReads,
  type TierStore,
} from './application/ports';
import {
  CancelCampaign,
  CreateCampaign,
  DecideCampaign,
  GetCampaign,
  ListAwards,
  ListCampaigns,
} from './application/use-cases/campaigns-admin.use-case';
import { MyIncentives, ViewDemandMap } from './application/use-cases/courier.use-case';
import { EvaluateAwards } from './application/use-cases/evaluate-awards.use-case';
import { RecordFact } from './application/use-cases/record-facts.use-case';
import { RefreshTiers } from './application/use-cases/refresh-tiers.use-case';
import { ViewCostReport, ViewTierOverview } from './application/use-cases/report.use-case';
import { INCENTIVES_PERMISSIONS } from './contracts/permissions';
import { INCENTIVES_AUDIT_ACTIONS } from './domain/audit-actions';
import { INCENTIVES_EVENTS } from './domain/events';
import { incentivesProviders } from './infrastructure/incentives-providers';
import {
  AdminIncentivesController,
  CourierIncentivesController,
} from './presentation/incentives.controllers';
import { evaluateAwardsJob, refreshTiersJob } from './presentation/jobs/incentives.jobs';
import { factSubscriptions } from './presentation/subscribers/facts.subscriptions';

const INCENTIVES_DEPENDENCIES = Symbol('IncentivesDependencies');

/** The provider of a use case over {@link IncentivesDependencies}. */
function useCase<U>(
  type: new (gate: UseCaseGate, deps: IncentivesDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, INCENTIVES_DEPENDENCIES],
    useFactory: (gate: UseCaseGate, deps: IncentivesDependencies) => new type(gate, deps),
  };
}

/**
 * Courier incentives (handoff 98): campaigns (peak bonus, challenge, streak, guaranteed hourly
 * minimum, referral bonus) an admin creates and a second admin approves, worked out every minute
 * from delivered deliveries and time online and paid through payouts (a `bonus` adjustment);
 * tiers by completed deliveries only, which let higher tiers take new open shifts earlier; the
 * live demand map of the courier app; the cost report. Everything is a setting (Settings >
 * Incentives: off, shadow or on; a money section). Every HTTP entry goes through a use case
 * behind the UseCaseGate.
 */
@Module({
  imports: [DeliveryModule, FleetModule, PayoutsModule, AgentsModule, ForecastingModule],
  controllers: [AdminIncentivesController, CourierIncentivesController],
  providers: [
    registerPermissions('incentives', INCENTIVES_PERMISSIONS),
    registerEvents('incentives', INCENTIVES_EVENTS),
    registerAuditActions('incentives', INCENTIVES_AUDIT_ACTIONS),
    PersistenceModule.outboxWriterFor('incentives'),
    PersistenceModule.auditWriterFor('incentives'),
    ...incentivesProviders,
    {
      provide: INCENTIVES_DEPENDENCIES,
      inject: [
        CAMPAIGN_REPOSITORY,
        AWARD_STORE,
        FACT_STORE,
        TIER_STORE,
        INCENTIVES_SETTINGS,
        OUTSIDE_READS,
        UNIT_OF_WORK,
        OUTBOX_WRITER,
        AUDIT_WRITER,
        ID_GENERATOR,
        CLOCK,
      ],
      useFactory: (
        campaigns: CampaignRepository,
        awards: AwardStore,
        facts: FactStore,
        tiers: TierStore,
        settings: IncentivesSettingsProvider,
        outside: OutsideReads,
        unitOfWork: UnitOfWork,
        outbox: OutboxWriter,
        audit: AuditWriter,
        ids: IdGenerator,
        clock: Clock,
      ): IncentivesDependencies => ({
        campaigns,
        awards,
        facts,
        tiers,
        settings,
        outside,
        unitOfWork,
        outbox,
        audit,
        ids,
        clock,
      }),
    },
    ...[
      CreateCampaign,
      DecideCampaign,
      CancelCampaign,
      ListCampaigns,
      GetCampaign,
      ListAwards,
      ViewCostReport,
      ViewTierOverview,
      MyIncentives,
      ViewDemandMap,
      RecordFact,
      EvaluateAwards,
      RefreshTiers,
    ].map((type) => useCase<unknown>(type)),
    registerSubscriptionsFrom('incentives', [RecordFact], (record: RecordFact) =>
      factSubscriptions(record),
    ),
    registerJobsFrom(
      'incentives',
      [EvaluateAwards, RefreshTiers],
      (evaluate: EvaluateAwards, refresh: RefreshTiers) => [
        evaluateAwardsJob(evaluate),
        refreshTiersJob(refresh),
      ],
    ),
  ],
})
export class IncentivesModule {}
