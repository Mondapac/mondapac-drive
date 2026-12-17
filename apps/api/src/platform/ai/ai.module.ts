import { Global, Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@mondapac-drive/shared-kernel';
import { CLOCK } from '../clock/clock.module';
import { ID_GENERATOR } from '../ids/ids.module';
import { MarketRegistry } from '../market-config/market-registry';
import { PersistenceModule } from '../persistence/persistence.module';
import { registerJobsFrom } from '../scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../unit-of-work/unit-of-work';
import { AiGateway } from './ai-gateway';
import { AnthropicMessagesProvider } from './anthropic-messages.provider';
import { GeminiProvider } from './gemini.provider';
import { OpenAiChatProvider } from './openai-chat.provider';
import { RouteModelProvider } from './route-model-provider';
import { CapabilityRegistry } from './capability-registry';
import { checkedInCatalogue } from './catalogue';
import { AI_ROUTE_CATALOGUE, type RouteCatalogue } from './catalogue/route-catalogue';
import { AI_GATEWAY_CONTROLS, MarketConfigGatewayControls } from './gateway-controls';
import { ModelGateway } from './model-gateway';
import { MODEL_PROVIDER } from './model-provider';
import { AiRouter } from './routing/ai-router';
import { AiUsage } from './usage/ai-usage';
import { aiReservationSweeperJob, aiUsageRetentionJob } from './usage/ai-usage-jobs';
import { AI_USAGE_STORE, type AiUsageStore } from './usage/ai-usage-store';

/**
 * `platform/ai` (handoff 84; Drive ADR-0002, a lite copy of the marketplace's AI gateway): the
 * only code that calls a model. It imports no module. Modules reach a model only through
 * {@link AiGateway}, imported only by the files on the boundary allow-list
 * (`.dependency-cruiser.cjs`), and register their capabilities in the
 * {@link CapabilityRegistry}. Tests replace {@link MODEL_PROVIDER} with a fake and
 * {@link AI_ROUTE_CATALOGUE} with checked rows, so `pnpm verify` never calls a model.
 *
 * The Market's AI settings are read from the Market configuration in force (the file's `ai`
 * section with the admin's changes in Settings > AI). The usage store is bound here only; its two
 * jobs (`platform.ai-reservation-sweeper`, `platform.ai-usage-retention`) run in the worker.
 */
@Global()
@Module({
  providers: [
    {
      provide: MODEL_PROVIDER,
      useFactory: () => {
        const anthropic = new AnthropicMessagesProvider();
        return new RouteModelProvider({
          'anthropic-api': anthropic,
          'bedrock-mantle': anthropic,
          'openai-api': new OpenAiChatProvider(),
          'gemini-api': new GeminiProvider(),
        });
      },
    },
    { provide: AI_ROUTE_CATALOGUE, useFactory: () => checkedInCatalogue() },
    ModelGateway,
    {
      provide: AiRouter,
      inject: [AI_ROUTE_CATALOGUE, ModelGateway, CLOCK],
      useFactory: (catalogue: RouteCatalogue, models: ModelGateway, clock: Clock) =>
        new AiRouter(catalogue, models, clock),
    },
    CapabilityRegistry,
    MarketConfigGatewayControls,
    { provide: AI_GATEWAY_CONTROLS, useExisting: MarketConfigGatewayControls },
    PersistenceModule.aiUsageStore(),
    {
      provide: AiUsage,
      inject: [UNIT_OF_WORK, AI_USAGE_STORE, CLOCK, ID_GENERATOR, MarketRegistry],
      useFactory: (
        unitOfWork: UnitOfWork,
        store: AiUsageStore,
        clock: Clock,
        ids: IdGenerator,
        markets: MarketRegistry,
      ) => new AiUsage(unitOfWork, store, clock, ids, markets),
    },
    registerJobsFrom('platform', [AiUsage], (usage: AiUsage) => [
      aiReservationSweeperJob(usage),
      aiUsageRetentionJob(usage),
    ]),
    AiGateway,
  ],
  exports: [AiGateway, CapabilityRegistry, AiUsage],
})
export class AiModule {}
