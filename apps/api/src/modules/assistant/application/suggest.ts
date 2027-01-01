import { err, ok, type CallContext, type Result } from '@mondapac-drive/shared-kernel';
import { acceptedAnswer } from '../domain/copilot';
import { AI_FAILED, AI_NOT_AVAILABLE, type AssistantFailure } from './failure';
import type { CopilotCapability, CopilotDependencies } from './ports';

/** A text an AI model wrote: always shown labelled as a suggestion, never stored. */
export interface Suggestion {
  readonly text: string;
  readonly model: string;
  readonly generatedAt: string;
}

/** One call of a copilot capability, outside any unit, with the check of its answer. */
export async function suggest(
  deps: CopilotDependencies,
  context: CallContext,
  capability: CopilotCapability,
  request: { readonly system: string; readonly input: string; readonly maxChars: number },
): Promise<Result<Suggestion, AssistantFailure>> {
  if (!(await deps.model.available(capability, context))) return err(AI_NOT_AVAILABLE);
  const now = deps.clock.now();
  const answer = await deps.model.write(capability, context, request);
  if (!answer.ok) return err(answer.reason === 'not-available' ? AI_NOT_AVAILABLE : AI_FAILED);
  const text = acceptedAnswer(answer.text, request.maxChars);
  if (text === null) return err(AI_FAILED);
  return ok({ text, model: answer.model, generatedAt: now.toString() });
}
