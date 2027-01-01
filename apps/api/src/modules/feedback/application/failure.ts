import { err, type Result } from '@mondapac-drive/shared-kernel';
import { FeedbackDomainError } from '../domain/errors';

/** A refused feedback request: a stable code API clients match on, and a message for people. */
export interface FeedbackFailure {
  readonly code: string;
  readonly message: string;
}

const failure = (code: string, message: string): FeedbackFailure =>
  Object.freeze({ code, message });

export const ACCESS_DENIED = failure('access.denied', 'Not allowed');
/** An unknown, malformed or expired tracking link: one answer for all (no token oracle). */
export const LINK_UNAVAILABLE = failure('feedback.link-unavailable', 'No such tracking link');
export const DELIVERY_NOT_FOUND = failure('feedback.delivery-not-found', 'No such delivery');
export const RATING_NOT_FOUND = failure('feedback.rating-not-found', 'No such rating');
export const PROBLEM_NOT_FOUND = failure('feedback.problem-not-found', 'No such problem report');
export const REQUEST_NOT_FOUND = failure('feedback.request-not-found', 'No such request');
export const ALREADY_RATED = failure('feedback.already-rated', 'This was rated already');
export const TIP_TAKEN = failure('feedback.tip-taken', 'A tip was already given');
export const TIP_UNAVAILABLE = failure(
  'feedback.tip-unavailable',
  'Tips need a payment gateway, which is not configured',
);
export const PHOTO_NOT_FOUND = failure('feedback.photo-not-found', 'No proof photo to show');
export const STORAGE_UNAVAILABLE = failure('feedback.storage-unavailable', 'Try again shortly');
export const CHANGED_CONCURRENTLY = failure(
  'feedback.changed',
  'It was changed at the same time; read it again',
);
export const NOT_YOUR_DELIVERY = failure(
  'feedback.not-your-delivery',
  'Only the delivery’s courier rates it',
);

/** Runs work and answers a broken domain rule as its refusal. */
export async function refusingBrokenRules<T>(
  work: () => Promise<Result<T, FeedbackFailure>>,
): Promise<Result<T, FeedbackFailure>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof FeedbackDomainError) {
      return err({ code: error.code, message: error.message });
    }
    throw error;
  }
}
