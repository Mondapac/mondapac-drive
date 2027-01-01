import type { Temporal } from '@mondapac-drive/shared-kernel';
import type { RecipientFeedbackView } from '../application/use-cases/recipient.use-case';
import type * as Wire from '../contracts/http';
import type { Preference, Problem, Rating, Tip, WindowRequest } from '../domain/feedback';

const iso = (instant: Temporal.Instant): string => instant.toString();
const maybeIso = (instant: Temporal.Instant | null): string | null =>
  instant === null ? null : instant.toString();

export const ratingBody = (rating: Rating): Wire.Rating => ({
  id: rating.id,
  deliveryId: rating.deliveryId,
  target: rating.target,
  score: rating.score,
  tags: rating.tags,
  comment: rating.comment,
  courierId: rating.courierId,
  merchantId: rating.merchantId,
  sellerKey: rating.sellerKey,
  sellerName: rating.sellerName,
  createdAt: iso(rating.createdAt),
  reviewStatus: rating.reviewStatus,
  reviewNote: rating.reviewNote,
  reviewedBy: rating.reviewedBy,
  reviewedAt: maybeIso(rating.reviewedAt),
});

/** A rating as its author sees it back: no review, courier or merchant. */
export const ownRatingBody = (rating: Rating): Wire.OwnRating => ({
  score: rating.score,
  tags: rating.tags,
  comment: rating.comment,
  createdAt: iso(rating.createdAt),
});

export const problemBody = (problem: Problem): Wire.Problem => ({
  id: problem.id,
  deliveryId: problem.deliveryId,
  merchantId: problem.merchantId,
  courierId: problem.courierId,
  type: problem.type,
  comment: problem.comment,
  status: problem.status,
  createdAt: iso(problem.createdAt),
  closedBy: problem.closedBy,
  closedAt: maybeIso(problem.closedAt),
  closeNote: problem.closeNote,
});

export const requestBody = (request: WindowRequest): Wire.WindowRequest => ({
  id: request.id,
  deliveryId: request.deliveryId,
  merchantId: request.merchantId,
  kind: request.kind,
  windowStart: iso(request.windowStart),
  windowEnd: iso(request.windowEnd),
  status: request.status,
  createdAt: iso(request.createdAt),
  closedBy: request.closedBy,
  closedAt: maybeIso(request.closedAt),
});

export const tipBody = (tip: Tip): Wire.Tip => ({
  id: tip.id,
  deliveryId: tip.deliveryId,
  courierId: tip.courierId,
  amount: tip.amount,
  currency: tip.currency,
  status: tip.status,
  createdAt: iso(tip.createdAt),
  paidAt: maybeIso(tip.paidAt),
});

export const preferenceBody = (preference: Preference): Wire.PreferenceView => ({
  dropPreference: preference.dropPreference,
  instructions: preference.instructions,
  safePlace: preference.safePlace,
});

/** The tracking page's view: the recipient's own things only, no ids of anyone. */
export const recipientBody = (view: RecipientFeedbackView): Wire.RecipientFeedback => ({
  phase: view.phase,
  language: view.language,
  languages: view.languages,
  actions: view.actions,
  preferences: view.preferences,
  windows: view.windows.map((window) => ({ start: iso(window.start), end: iso(window.end) })),
  requests: view.requests.map((request) => ({
    kind: request.kind,
    status: request.status,
    windowStart: iso(request.windowStart),
    windowEnd: iso(request.windowEnd),
  })),
  requestsLeft: view.requestsLeft,
  rating: view.rating === null ? null : ownRatingBody(view.rating),
  ratingTags: view.ratingTags,
  commentMaxLength: view.commentMaxLength,
  problemTypes: view.problemTypes,
  problemsLeft: view.problemsLeft,
  problemCommentMaxLength: view.problemCommentMaxLength,
  tip: view.tip,
});
