import type { CallContext, Clock, Id, MarketId, Result } from '@mondapac-drive/shared-kernel';
import type { HelpArticle, HelpFacts } from '../domain/articles';
import type { AssistantFailure } from './failure';

/** The Market's `assistant` settings in force, with the facts its placeholders stand for. */
export interface AssistantSettings {
  readonly courierHelp: {
    readonly enabled: boolean;
    readonly maxResults: number;
    readonly maxQuestionLength: number;
  };
  readonly copilot: {
    readonly replyLanguages: readonly string[];
    readonly summaryMaxChars: number;
    readonly replyMaxChars: number;
  };
  readonly articles: readonly HelpArticle[];
  readonly facts: HelpFacts;
}

export const ASSISTANT_SETTINGS = Symbol('assistant.settings');
export interface AssistantSettingsProvider {
  get(marketId: MarketId): AssistantSettings;
}

/** One delivery's allow-listed timeline, read through delivery's public use case. */
export const DELIVERY_TIMELINES = Symbol('assistant.delivery-timelines');
export interface DeliveryTimelines {
  of(context: CallContext, deliveryId: Id<'Delivery'>): Promise<Result<string, AssistantFailure>>;
}

export type CopilotCapability = 'summary' | 'reply-draft';

export type CopilotAnswer =
  | { readonly ok: true; readonly text: string; readonly model: string }
  | { readonly ok: false; readonly reason: 'not-available' | 'failed' };

export const COPILOT_MODEL = Symbol('assistant.copilot-model');
export interface CopilotModel {
  /** The capability is on, has a usable route and room under its caps. */
  available(capability: CopilotCapability, context: CallContext): Promise<boolean>;
  write(
    capability: CopilotCapability,
    context: CallContext,
    request: { readonly system: string; readonly input: string; readonly maxChars: number },
  ): Promise<CopilotAnswer>;
}

export interface CopilotDependencies {
  readonly settings: AssistantSettingsProvider;
  readonly timelines: DeliveryTimelines;
  readonly model: CopilotModel;
  readonly clock: Clock;
}
