import { z } from 'zod';

/** The feedback module's courier responses (`/feedback/courier/...`), checked like every answer. */

export const RATING_STOPS = ['pickup', 'dropoff'] as const;
export type RatingStop = (typeof RATING_STOPS)[number];

const DROP_PREFERENCES = ['leave_at_door', 'hand_to_me'] as const;

export const ownRating = z.object({
  score: z.number().int().min(1).max(5),
  tags: z.array(z.string()),
  comment: z.string().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type OwnRating = z.infer<typeof ownRating>;

const ratingTag = z.object({ code: z.string().min(1), label: z.string() });
export type RatingTag = z.infer<typeof ratingTag>;

const recipientWishes = z.object({
  dropPreference: z.enum(DROP_PREFERENCES).nullable(),
  instructions: z.string().nullable(),
  safePlace: z.string().nullable(),
});
export type RecipientWishes = z.infer<typeof recipientWishes>;

export const jobFeedback = z.object({
  /** Null when the recipient said nothing, and once the delivery ended. */
  recipient: recipientWishes.nullable(),
  enabled: z.boolean(),
  pickup: ownRating.nullable(),
  dropoff: ownRating.nullable(),
  tags: z.object({ pickup: z.array(ratingTag), dropoff: z.array(ratingTag) }),
  commentMaxLength: z.number().int().min(0),
});
export type JobFeedback = z.infer<typeof jobFeedback>;

export interface StopRatingInput {
  readonly target: RatingStop;
  readonly score: number;
  readonly tags: readonly string[];
  readonly comment?: string | null;
}
