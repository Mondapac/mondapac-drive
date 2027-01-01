import { Module } from '@nestjs/common';
import type { Clock } from '@mondapac-drive/shared-kernel';
import { USE_CASE_GATE, type UseCaseGate } from '../../platform/authz';
import { CLOCK } from '../../platform/clock/clock.module';
import { MarketRegistry } from '../../platform/market-config/market-registry';
import { DeliveryModule, DeliveryTimelineForAi } from '../delivery';
import {
  ASSISTANT_SETTINGS,
  COPILOT_MODEL,
  DELIVERY_TIMELINES,
  type AssistantSettingsProvider,
  type CopilotDependencies,
  type CopilotModel,
  type DeliveryTimelines,
} from './application/ports';
import { CopilotStatus } from './application/use-cases/copilot-status.use-case';
import { CourierHelp } from './application/use-cases/courier-help.use-case';
import { DeliverySummary } from './application/use-cases/delivery-summary.use-case';
import { HelpPreview } from './application/use-cases/help-preview.use-case';
import { ReplyDraft } from './application/use-cases/reply-draft.use-case';
import {
  ConfigAssistantSettings,
  DeliveryModuleTimelines,
} from './infrastructure/assistant-adapters';
import { assistantAiProviders } from './infrastructure/assistant-ai';
import { AdminAssistantController } from './presentation/admin-assistant.controller';
import { CourierHelpController } from './presentation/courier-help.controller';

const help = <U>(type: new (gate: UseCaseGate, settings: AssistantSettingsProvider) => U) => ({
  provide: type,
  inject: [USE_CASE_GATE, ASSISTANT_SETTINGS],
  useFactory: (gate: UseCaseGate, settings: AssistantSettingsProvider) => new type(gate, settings),
});

const copilot = <U>(type: new (gate: UseCaseGate, deps: CopilotDependencies) => U) => ({
  provide: type,
  inject: [USE_CASE_GATE, ASSISTANT_SETTINGS, DELIVERY_TIMELINES, COPILOT_MODEL, CLOCK],
  useFactory: (
    gate: UseCaseGate,
    settings: AssistantSettingsProvider,
    timelines: DeliveryTimelines,
    model: CopilotModel,
    clock: Clock,
  ) => new type(gate, { settings, timelines, model, clock }),
});

/**
 * Assistant (package 103): the courier help (deterministic, over the admin's articles) and the
 * support copilot (two AI suggestions about one delivery, off until an admin turns them on). It
 * stores nothing and reaches delivery through its public use case only.
 */
@Module({
  imports: [DeliveryModule],
  controllers: [CourierHelpController, AdminAssistantController],
  providers: [
    ...assistantAiProviders,
    {
      provide: ASSISTANT_SETTINGS,
      inject: [MarketRegistry],
      useFactory: (markets: MarketRegistry) => new ConfigAssistantSettings(markets),
    },
    {
      provide: DELIVERY_TIMELINES,
      inject: [DeliveryTimelineForAi],
      useFactory: (timeline: DeliveryTimelineForAi) => new DeliveryModuleTimelines(timeline),
    },
    help(CourierHelp),
    help(HelpPreview),
    {
      provide: CopilotStatus,
      inject: [USE_CASE_GATE, COPILOT_MODEL],
      useFactory: (gate: UseCaseGate, model: CopilotModel) => new CopilotStatus(gate, model),
    },
    copilot(DeliverySummary),
    copilot(ReplyDraft),
  ],
})
export class AssistantModule {}
