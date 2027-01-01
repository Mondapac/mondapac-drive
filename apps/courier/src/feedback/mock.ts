import { ApiError } from '../api/client';
import type { Job } from '../api/schemas';
import type { Clock } from '../platform/clock/clock';
import type { FeedbackApi } from './api';
import fixture from './mock-feedback.json';
import type { JobFeedback, OwnRating, RatingStop, RecipientWishes } from './schemas';

interface Options {
  readonly clock: Clock;
  /** The mock backend's deliveries, whose status says what may be shown and rated. */
  readonly jobs: Map<string, Job>;
  readonly requireSession: () => void;
  /** The demo build: every recipient left instructions. */
  readonly sampleRecipient?: boolean;
}

/** As the API: the pickup once the parcel is on board, the drop-off once the delivery ended. */
const MAY_RATE: Readonly<Record<RatingStop, readonly Job['status'][]>> = {
  pickup: ['PICKED_UP', 'AT_DROPOFF', 'DELIVERED', 'DELIVERY_FAILED', 'RETURNING', 'RETURNED'],
  dropoff: ['DELIVERED', 'DELIVERY_FAILED', 'RETURNING', 'RETURNED'],
};
const ENDED: readonly Job['status'][] = [
  'DELIVERED',
  'DELIVERY_FAILED',
  'RETURNING',
  'RETURNED',
  'CANCELLED',
];

/** The feedback routes in memory, for development and the screen tests. */
export function createMockFeedback({ clock, jobs, requireSession, sampleRecipient }: Options) {
  const flags = { enabled: true, commentMaxLength: fixture.commentMaxLength };
  const wishes = new Map<string, RecipientWishes | null>();
  const ratings = new Map<string, OwnRating>();

  function jobOf(deliveryId: string): Job {
    requireSession();
    const job = jobs.get(deliveryId);
    if (!job) throw new ApiError(404, 'feedback.delivery-not-found');
    return job;
  }

  function view(deliveryId: string): JobFeedback {
    const running = !ENDED.includes(jobOf(deliveryId).status);
    const given = wishes.has(deliveryId)
      ? wishes.get(deliveryId)!
      : sampleRecipient
        ? (fixture.sampleRecipient as RecipientWishes)
        : null;
    return {
      recipient: running ? given : null,
      enabled: flags.enabled,
      pickup: ratings.get(`${deliveryId}:pickup`) ?? null,
      dropoff: ratings.get(`${deliveryId}:dropoff`) ?? null,
      tags: fixture.tags,
      commentMaxLength: flags.commentMaxLength,
    };
  }

  /** As the API: a refusal is a rejected promise, never a throw. */
  const answer = <T>(build: () => T): Promise<T> => new Promise((resolve) => resolve(build()));

  const api: FeedbackApi = {
    jobFeedback: (deliveryId) => answer(() => view(deliveryId)),
    rateStop: (deliveryId, { target, score, tags, comment }) =>
      answer(() => {
        const job = jobOf(deliveryId);
        if (!flags.enabled) throw new ApiError(409, 'feedback.action-off');
        if (!MAY_RATE[target].includes(job.status)) {
          throw new ApiError(409, 'feedback.too-early');
        }
        const known = new Set(fixture.tags[target].map((tag) => tag.code));
        if (!Number.isInteger(score) || score < 1 || score > 5) {
          throw new ApiError(400, 'validation.failed');
        }
        if (tags.some((tag) => !known.has(tag))) throw new ApiError(422, 'feedback.tag-unknown');
        const text = comment?.trim() || null;
        if ((text?.length ?? 0) > flags.commentMaxLength) {
          throw new ApiError(422, 'feedback.text-too-long');
        }
        const key = `${deliveryId}:${target}`;
        if (ratings.has(key)) throw new ApiError(409, 'feedback.already-rated');
        const rating: OwnRating = {
          score,
          tags: [...tags],
          comment: text,
          createdAt: new Date(clock.now()).toISOString(),
        };
        ratings.set(key, rating);
        return rating;
      }),
  };

  /** What tests (and only tests) set up. */
  const inspect = {
    set: (change: Partial<typeof flags>) => {
      Object.assign(flags, change);
    },
    /** The recipient's wishes for a delivery. */
    wish: (deliveryId: string, given: Partial<RecipientWishes>) => {
      wishes.set(deliveryId, {
        dropPreference: null,
        instructions: null,
        safePlace: null,
        ...given,
      });
    },
  };

  return { api, inspect };
}
