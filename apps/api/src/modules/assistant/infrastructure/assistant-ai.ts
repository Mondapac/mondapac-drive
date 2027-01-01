import type { Provider } from '@nestjs/common';
import type { CallContext } from '@mondapac-drive/shared-kernel';
import { AiGateway } from '../../../platform/ai/ai-gateway';
import type { CapabilitySpec } from '../../../platform/ai/capability';
import { registerCapabilities } from '../../../platform/ai/capability-registry';
import {
  COPILOT_MODEL,
  type CopilotAnswer,
  type CopilotCapability,
  type CopilotModel,
} from '../application/ports';
import {
  DELIVERY_SUMMARY_CAPABILITY,
  DELIVERY_SUMMARY_PROMPT_VERSION,
  REPLY_DRAFT_CAPABILITY,
  REPLY_DRAFT_PROMPT_VERSION,
} from '../domain/copilot';

/** The two copilot capabilities (package 103): admin, `write`, no tools, on a click. */
const spec = (id: string, promptVersion: string): CapabilitySpec => ({
  id,
  audience: 'admin',
  task: 'write',
  maxInputTokens: 4_000,
  maxOutputTokens: 2_000,
  timeoutMs: 15_000,
  promptVersion,
  dataCategories: ['delivery-timeline'],
});

export const ASSISTANT_CAPABILITY_SPECS: Readonly<Record<CopilotCapability, CapabilitySpec>> = {
  summary: spec(DELIVERY_SUMMARY_CAPABILITY, DELIVERY_SUMMARY_PROMPT_VERSION),
  'reply-draft': spec(REPLY_DRAFT_CAPABILITY, REPLY_DRAFT_PROMPT_VERSION),
};

/** {@link CopilotModel} on the AI gateway (on the boundary allow-list). */
export class GatewayCopilotModel implements CopilotModel {
  constructor(private readonly gateway: AiGateway) {}

  async available(capability: CopilotCapability, context: CallContext): Promise<boolean> {
    return (await this.gateway.status(ASSISTANT_CAPABILITY_SPECS[capability].id, context)).on;
  }

  async write(
    capability: CopilotCapability,
    context: CallContext,
    request: { readonly system: string; readonly input: string; readonly maxChars: number },
  ): Promise<CopilotAnswer> {
    const { id, maxOutputTokens } = ASSISTANT_CAPABILITY_SPECS[capability];
    const run = await this.gateway.run(id, context, {
      system: request.system,
      messages: [{ role: 'user', text: request.input }],
      // A token is at least about a character in every script; longer answers are refused anyway.
      maxOutputTokens: Math.min(maxOutputTokens, request.maxChars),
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

export const assistantAiProviders: Provider[] = [
  registerCapabilities('assistant', Object.values(ASSISTANT_CAPABILITY_SPECS)),
  {
    provide: COPILOT_MODEL,
    inject: [AiGateway],
    useFactory: (gateway: AiGateway) => new GatewayCopilotModel(gateway),
  },
];
