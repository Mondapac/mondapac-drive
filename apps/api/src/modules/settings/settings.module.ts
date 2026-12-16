import { Module, type FactoryProvider } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { registerPermissions, USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import type { SettingsDependencies } from './application/dependencies';
import type { MarketSettingsView, SettingChangeRepository } from './application/ports';
import { SETTING_CHANGES, SETTINGS_VIEW_PORT } from './application/tokens';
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
} from './application/use-cases/settings.use-case';
import { SETTINGS_PERMISSIONS } from './contracts/permissions';
import { SETTINGS_AUDIT_ACTIONS } from './domain/audit-actions';
import { settingsAiProviders } from './infrastructure/settings-ai';
import { settingsProviders } from './infrastructure/settings-providers';
import { AdminSettingsController } from './presentation/admin-settings.controller';

/** The provider of one use case: the gate and every settings port. */
function useCase<U>(
  type: new (gate: UseCaseGate, deps: SettingsDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      SETTING_CHANGES,
      SETTINGS_VIEW_PORT,
      UNIT_OF_WORK,
      AUDIT_WRITER,
      CLOCK,
      ID_GENERATOR,
    ],
    useFactory: (
      gate: UseCaseGate,
      changes: SettingChangeRepository,
      view: MarketSettingsView,
      unitOfWork: UnitOfWork,
      audit: AuditWriter,
      clock: Clock,
      ids: IdGenerator,
    ) => new type(gate, { changes, view, unitOfWork, audit, clock, ids }),
  };
}

/**
 * Market settings in the panel (handoff 69): the rate card, dispatch rules, service levels,
 * booking windows, operating hours, recipient texts and service areas, changed at run time
 * instead of a deploy. Each change is versioned, applies from an instant, and is audited; a
 * price change needs a second admin. The JSON files stay the defaults, and the platform's
 * MarketOverrides applies the approved changes over them in every process.
 */
@Module({
  controllers: [AdminSettingsController],
  providers: [
    registerPermissions('settings', SETTINGS_PERMISSIONS),
    registerAuditActions('settings', SETTINGS_AUDIT_ACTIONS),
    PersistenceModule.auditWriterFor('settings'),
    ...settingsProviders,
    ...settingsAiProviders,
    useCase(ViewSettingsSection),
    useCase(ListSettingChanges),
    useCase(ProposePriceChange),
    useCase(ChangeDispatchRules),
    useCase(ChangeOperationsSettings),
    useCase(ApprovePriceChange),
    useCase(RejectPriceChange),
    useCase(WithdrawPriceChange),
    useCase(WithdrawDispatchChange),
    useCase(WithdrawOperationsChange),
  ],
})
export class SettingsModule {}
