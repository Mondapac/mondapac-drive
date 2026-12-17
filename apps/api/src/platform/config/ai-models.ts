import { ProviderSecret } from './payment-provider';

/**
 * The AI model routes' server keys and the kill switch (handoff 84; Drive ADR-0002):
 * `AI_ANTHROPIC_API_KEY` is the key of the `anthropic-api` route, `AI_BEDROCK_API_KEY` that of
 * the `bedrock-mantle` route (Amazon Bedrock, Sydney), `AI_OPENAI_API_KEY` that of the
 * `openai-api` route and `AI_GEMINI_API_KEY` that of the `gemini-api` route (package 85), one
 * each for every hosted Market. Unset,
 * the route is not usable. `AI_KILL_SWITCH=true` turns every AI capability off whatever the
 * settings say. Keys print as a marker only; only platform/ai's model gateway reads them.
 */
export interface AiModelsConfig {
  readonly killSwitch: boolean;
  readonly anthropicApiKey: ProviderSecret | null;
  readonly bedrockApiKey: ProviderSecret | null;
  readonly openAiApiKey: ProviderSecret | null;
  readonly geminiApiKey: ProviderSecret | null;
}

const ANTHROPIC_KEY = /^[A-Za-z0-9_-]{20,500}$/;
const BEDROCK_KEY = /^[A-Za-z0-9+/=_-]{20,2000}$/;
const OPENAI_KEY = /^[A-Za-z0-9_-]{20,500}$/;
const GEMINI_KEY = /^[A-Za-z0-9_-]{20,200}$/;

/** Parses the variables. Issues name the variable and never echo a value. */
export function parseAiModels(env: Record<string, string | undefined>): {
  readonly config: AiModelsConfig;
  readonly issues: readonly string[];
} {
  const issues: string[] = [];
  const kill = (env.AI_KILL_SWITCH ?? '').trim() || 'false';
  if (kill !== 'true' && kill !== 'false') issues.push('AI_KILL_SWITCH: must be true or false');
  const key = (name: string, pattern: RegExp, shape: string): ProviderSecret | null => {
    const value = (env[name] ?? '').trim();
    if (value === '') return null;
    if (!pattern.test(value)) {
      issues.push(`${name}: must be ${shape}`);
      return null;
    }
    return new ProviderSecret(value);
  };
  return {
    config: Object.freeze({
      killSwitch: kill === 'true',
      anthropicApiKey: key('AI_ANTHROPIC_API_KEY', ANTHROPIC_KEY, '20 to 500 of A-Z a-z 0-9 _ -'),
      bedrockApiKey: key('AI_BEDROCK_API_KEY', BEDROCK_KEY, '20 to 2000 of A-Z a-z 0-9 + / = _ -'),
      openAiApiKey: key('AI_OPENAI_API_KEY', OPENAI_KEY, '20 to 500 of A-Z a-z 0-9 _ -'),
      geminiApiKey: key('AI_GEMINI_API_KEY', GEMINI_KEY, '20 to 200 of A-Z a-z 0-9 _ -'),
    }),
    issues,
  };
}
