import type { Provider } from '@nestjs/common';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { AiGateway } from '../../../platform/ai/ai-gateway';
import type { CapabilitySpec } from '../../../platform/ai/capability';
import { registerCapabilities } from '../../../platform/ai/capability-registry';
import {
  DELAY_EXPLANATION_CAPABILITY,
  DELAY_EXPLANATION_PROMPT_VERSION,
  DELAY_EXPLANATION_SYSTEM,
} from '../domain/delay-explanation';
import { DELAY_EXPLAINER, type AiSuggestion, type DelayExplainer } from '../application/ports';

/**
 * `delivery.delay-explanation` (handoff 84): admin, `write`, no tools, on a click. About 2,000
 * input tokens for a long timeline, 300 output tokens.
 */
export const DELAY_EXPLANATION_SPEC: CapabilitySpec = {
  id: DELAY_EXPLANATION_CAPABILITY,
  audience: 'admin',
  task: 'write',
  maxInputTokens: 4_000,
  maxOutputTokens: 300,
  timeoutMs: 15_000,
  promptVersion: DELAY_EXPLANATION_PROMPT_VERSION,
  dataCategories: ['delivery-timeline'],
};

/** {@link DelayExplainer} on the AI gateway (on the boundary allow-list). */
export class GatewayDelayExplainer implements DelayExplainer {
  constructor(private readonly gateway: AiGateway) {}

  async available(context: CallContext): Promise<boolean> {
    return (await this.gateway.status(DELAY_EXPLANATION_CAPABILITY, context)).on;
  }

  async explain(context: CallContext, input: string): Promise<AiSuggestion> {
    const run = await this.gateway.run(DELAY_EXPLANATION_CAPABILITY, context, {
      system: DELAY_EXPLANATION_SYSTEM,
      messages: [{ role: 'user', text: input }],
      maxOutputTokens: DELAY_EXPLANATION_SPEC.maxOutputTokens,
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

export const deliveryAiProviders: Provider[] = [
  registerCapabilities('delivery', [DELAY_EXPLANATION_SPEC]),
  {
    provide: DELAY_EXPLAINER,
    inject: [AiGateway],
    useFactory: (gateway: AiGateway) => new GatewayDelayExplainer(gateway),
  },
];
