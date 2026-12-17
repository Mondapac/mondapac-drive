import type { Provider } from '@nestjs/common';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { USE_CASE_GATE, type UseCaseGate } from '../../../platform/authz';
import { AiGateway } from '../../../platform/ai/ai-gateway';
import {
  AI_STATUS_READER,
  ViewAiStatus,
  type AiStatus,
  type AiStatusReader,
} from '../application/use-cases/view-ai-status.use-case';

/**
 * The settings module's read of the AI gateway (handoff 84), on the boundary allow-list of
 * `model-entry-only-from-the-allow-list`: it reads the status, never runs a model.
 */
export class GatewayAiStatusReader implements AiStatusReader {
  constructor(private readonly gateway: AiGateway) {}

  async read(context: CallContext): Promise<AiStatus> {
    const overview = await this.gateway.overview(context);
    return {
      killSwitch: overview.killSwitch,
      keys: overview.keys,
      models: overview.models,
      routes: overview.routes,
      capabilities: overview.capabilities.map((capability) => ({
        id: capability.id,
        dataCategories: capability.dataCategories,
        on: capability.status.on,
        reason: capability.status.on ? null : capability.status.reason,
      })),
      spend: overview.spend,
    };
  }
}

export const settingsAiProviders: Provider[] = [
  {
    provide: AI_STATUS_READER,
    inject: [AiGateway],
    useFactory: (gateway: AiGateway) => new GatewayAiStatusReader(gateway),
  },
  {
    provide: ViewAiStatus,
    inject: [USE_CASE_GATE, AI_STATUS_READER],
    useFactory: (gate: UseCaseGate, reader: AiStatusReader) => new ViewAiStatus(gate, reader),
  },
];
