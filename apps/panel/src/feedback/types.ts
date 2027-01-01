// The feedback API as the panel reads it (apps/api/src/modules/feedback/contracts/http.ts).

export type RatingTarget = 'delivery' | 'pickup' | 'dropoff';
export type ReviewStatus = 'none' | 'open' | 'closed';
export type RequestStatus = 'sent' | 'done' | 'declined';

export interface Rating {
  readonly id: string;
  readonly deliveryId: string;
  readonly target: RatingTarget;
  readonly score: number;
  readonly tags: readonly string[];
  readonly comment: string | null;
  readonly courierId: string | null;
  readonly merchantId: string;
  readonly sellerKey: string | null;
  readonly sellerName: string | null;
  readonly createdAt: string;
  readonly reviewStatus: ReviewStatus;
  readonly reviewNote: string | null;
  readonly reviewedBy: string | null;
  readonly reviewedAt: string | null;
}

export interface Problem {
  readonly id: string;
  readonly deliveryId: string;
  readonly merchantId: string;
  readonly courierId: string | null;
  readonly type: string;
  readonly comment: string | null;
  readonly status: 'open' | 'closed';
  readonly createdAt: string;
  readonly closedBy: string | null;
  readonly closedAt: string | null;
  readonly closeNote: string | null;
}

export interface WindowRequest {
  readonly id: string;
  readonly deliveryId: string;
  readonly merchantId: string;
  readonly kind: 'reschedule' | 'redelivery';
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly status: RequestStatus;
  readonly createdAt: string;
  readonly closedBy: string | null;
  readonly closedAt: string | null;
}

export interface Tip {
  readonly id: string;
  readonly deliveryId: string;
  readonly courierId: string;
  /** Integer minor units of `currency`. */
  readonly amount: number;
  readonly currency: string;
  readonly status: 'pending' | 'paid' | 'failed' | 'expired';
  readonly createdAt: string;
  readonly paidAt: string | null;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly total: number;
}

export interface ScoreSummary {
  readonly count: number;
  readonly average: number | null;
  /** How many ratings gave 1, 2, 3, 4 and 5 stars. */
  readonly distribution: readonly number[];
}

export interface RatingSummary {
  readonly days: number;
  readonly capped: boolean;
  readonly targets: Readonly<Record<RatingTarget, ScoreSummary>>;
  readonly couriers: readonly (ScoreSummary & { readonly courierId: string })[];
  readonly sellers: readonly (ScoreSummary & {
    readonly sellerKey: string;
    readonly sellerName: string;
  })[];
  readonly tags: Readonly<Record<RatingTarget, Readonly<Record<string, number>>>>;
}

export interface DeliveryFeedback {
  readonly preference: {
    readonly dropPreference: 'leave_at_door' | 'hand_to_me' | null;
    readonly instructions: string | null;
    readonly safePlace: string | null;
  } | null;
  readonly ratings: readonly Rating[];
  readonly problems: readonly Problem[];
  readonly requests: readonly WindowRequest[];
  readonly tips: readonly Tip[];
}

export const FEEDBACK_KEYS = {
  view: 'feedback.feedback.view',
  manage: 'feedback.feedback.manage',
} as const;

export const RATING_TARGETS = ['delivery', 'pickup', 'dropoff'] as const;
