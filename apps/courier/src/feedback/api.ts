import type { z } from 'zod';
import {
  jobFeedback,
  ownRating,
  type JobFeedback,
  type OwnRating,
  type StopRatingInput,
} from './schemas';

/** The feedback part of `CourierApi`. */
export interface FeedbackApi {
  jobFeedback(deliveryId: string): Promise<JobFeedback>;
  /** Once per stop: refused `feedback.already-rated`, `feedback.too-early` or `.too-late`. */
  rateStop(deliveryId: string, input: StopRatingInput): Promise<OwnRating>;
}

/** The HTTP client's `call`, so that sessions, timeouts and errors stay in one place. */
type Call = <T>(
  method: string,
  route: () => string,
  schema: z.ZodType<T>,
  body?: unknown,
) => Promise<T>;

export function createHttpFeedbackApi(call: Call, segment: (id: string) => string): FeedbackApi {
  const base = (deliveryId: string) => `/feedback/courier/deliveries/${segment(deliveryId)}`;
  return {
    jobFeedback: (id) => call('GET', () => base(id), jobFeedback),
    rateStop: (id, input) => call('POST', () => `${base(id)}/ratings`, ownRating, input),
  };
}
