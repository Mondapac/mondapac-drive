export interface AssistantFailure {
  readonly code: string;
  readonly message: string;
}

export const ACCESS_DENIED: AssistantFailure = Object.freeze({
  code: 'access.denied',
  message: 'Not allowed',
});
export const QUESTION_TOO_LONG: AssistantFailure = Object.freeze({
  code: 'assistant.question-too-long',
  message: 'The question is too long',
});
export const INVALID_INPUT: AssistantFailure = Object.freeze({
  code: 'assistant.invalid-input',
  message: 'The input is not valid',
});
export const AI_NOT_AVAILABLE: AssistantFailure = Object.freeze({
  code: 'ai.not-available',
  message: 'The AI suggestion is not available now; the page works as before',
});
export const AI_FAILED: AssistantFailure = Object.freeze({
  code: 'ai.failed',
  message: 'The AI suggestion could not be written now; try again later',
});
