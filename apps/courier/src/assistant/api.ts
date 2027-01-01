import type { z } from 'zod';
import { courierHelp, type CourierHelp } from './schemas';

/** The courier help part of `CourierApi`. */
export interface AssistantApi {
  /**
   * The published help articles in `locale`: all of them, or the best matches for a question.
   * Refused 400 `assistant.question-too-long`. The question is never stored by the server;
   * the app must not log or keep it either.
   */
  courierHelp(locale: string, question?: string): Promise<CourierHelp>;
}

/** The HTTP client's `call`, so that sessions, timeouts and errors stay in one place. */
type Call = <T>(
  method: string,
  route: () => string,
  schema: z.ZodType<T>,
  body?: unknown,
) => Promise<T>;

/** Fixed, with no query string: server logs record URLs, so the question goes in the body. */
export const COURIER_HELP_ROUTE = '/assistant/courier/help';

export function createHttpAssistantApi(call: Call): AssistantApi {
  return {
    courierHelp: (locale, question) => {
      const q = question?.trim();
      return call('POST', () => COURIER_HELP_ROUTE, courierHelp, q ? { locale, q } : { locale });
    },
  };
}
