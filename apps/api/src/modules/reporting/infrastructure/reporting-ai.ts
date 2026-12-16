import type { Provider } from '@nestjs/common';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { AiGateway } from '../../../platform/ai/ai-gateway';
import type { CapabilitySpec } from '../../../platform/ai/capability';
import { registerCapabilities } from '../../../platform/ai/capability-registry';
import {
  OPS_SUMMARY_CAPABILITY,
  OPS_SUMMARY_PROMPT_VERSION,
  OPS_SUMMARY_SYSTEM,
} from '../domain/ops-summary';
import { OPS_SUMMARY_WRITER, type AiSuggestion, type OpsSummaryWriter } from '../application/ports';

/**
 * `reporting.ops-summary` (handoff 84): admin, `write`, no tools, on a click. About 10,000 input
 * tokens at most (a 30-day report with 20 areas is about 3,000) and 600 output tokens.
 */
export const OPS_SUMMARY_SPEC: CapabilitySpec = {
  id: OPS_SUMMARY_CAPABILITY,
  audience: 'admin',
  task: 'write',
  maxInputTokens: 10_000,
  maxOutputTokens: 600,
  timeoutMs: 20_000,
  promptVersion: OPS_SUMMARY_PROMPT_VERSION,
  dataCategories: ['ops-report-aggregates'],
};

/** {@link OpsSummaryWriter} on the AI gateway (on the boundary allow-list). */
export class GatewayOpsSummaryWriter implements OpsSummaryWriter {
  constructor(private readonly gateway: AiGateway) {}

  async available(context: CallContext): Promise<boolean> {
    return (await this.gateway.status(OPS_SUMMARY_CAPABILITY, context)).on;
  }

  async write(context: CallContext, input: string): Promise<AiSuggestion> {
    const run = await this.gateway.run(OPS_SUMMARY_CAPABILITY, context, {
      system: OPS_SUMMARY_SYSTEM,
      messages: [{ role: 'user', text: input }],
      maxOutputTokens: OPS_SUMMARY_SPEC.maxOutputTokens,
    });
    if (!run.ok) {
      return {
        ok: false,
        reason: run.reason === 'off' || run.reason === 'over-budget' ? 'not-available' : 'failed',
      };
    }
    if (run.turn.stop !== 'end') return { ok: false, reason: 'failed' };
    return { ok: true, text: run.turn.text, model: run.route.model };
  }
}

export const reportingAiProviders: Provider[] = [
  registerCapabilities('reporting', [OPS_SUMMARY_SPEC]),
  {
    provide: OPS_SUMMARY_WRITER,
    inject: [AiGateway],
    useFactory: (gateway: AiGateway) => new GatewayOpsSummaryWriter(gateway),
  },
];
