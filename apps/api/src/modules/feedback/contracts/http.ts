// The wire shapes of feedback's routes (handoff 95), for the panel, the courier app and the
// tracking page. Times are ISO instants; money is integer minor units with its currency.

export type RatingTarget = 'delivery' | 'pickup' | 'dropoff';
export type ReviewStatus = 'none' | 'open' | 'closed';
export type DropPreference = 'leave_at_door' | 'hand_to_me';
export type RequestKind = 'reschedule' | 'redelivery';
export type RequestStatus = 'sent' | 'done' | 'declined';
export type TipStatus = 'pending' | 'paid' | 'failed' | 'expired';
export type Phase = 'running' | 'delivered' | 'not_delivered' | 'cancelled';

export interface RatingTag {
  readonly code: string;
  readonly label: string;
}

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

/** The recipient's own rating, as the tracking page shows it back. */
export interface OwnRating {
  readonly score: number;
  readonly tags: readonly string[];
  readonly comment: string | null;
  readonly createdAt: string;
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
  readonly kind: RequestKind;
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
  readonly amount: number;
  readonly currency: string;
  readonly status: TipStatus;
  readonly createdAt: string;
  readonly paidAt: string | null;
}

export interface PreferenceView {
  readonly dropPreference: DropPreference | null;
  readonly instructions: string | null;
  readonly safePlace: string | null;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly total: number;
}

/** GET /feedback/links/:token: what the tracking page offers the recipient. */
export interface RecipientFeedback {
  readonly phase: Phase;
  readonly language: string;
  readonly languages: readonly string[];
  readonly actions: {
    readonly instructions: boolean;
    readonly dropPreference: boolean;
    readonly reschedule: boolean;
    readonly redelivery: boolean;
    readonly proofPhoto: boolean;
    readonly reportProblem: boolean;
    readonly rate: boolean;
    readonly tip: boolean;
  };
  readonly preferences: PreferenceView & {
    readonly maxLength: number;
    readonly changesLeft: number;
  };
  readonly windows: readonly { readonly start: string; readonly end: string }[];
  readonly requests: readonly {
    readonly kind: RequestKind;
    readonly status: RequestStatus;
    readonly windowStart: string;
    readonly windowEnd: string;
  }[];
  readonly requestsLeft: number;
  readonly rating: OwnRating | null;
  readonly ratingTags: readonly RatingTag[];
  readonly commentMaxLength: number;
  readonly problemTypes: readonly string[];
  readonly problemsLeft: number;
  readonly problemCommentMaxLength: number;
  readonly tip: {
    readonly presets: readonly number[];
    readonly max: number;
    readonly currency: string;
    readonly given: { readonly amount: number; readonly status: TipStatus } | null;
  } | null;
}

/** GET /feedback/courier/deliveries/:deliveryId */
export interface CourierFeedback {
  readonly recipient: PreferenceView | null;
  readonly enabled: boolean;
  readonly pickup: OwnRating | null;
  readonly dropoff: OwnRating | null;
  readonly tags: { readonly pickup: readonly RatingTag[]; readonly dropoff: readonly RatingTag[] };
  readonly commentMaxLength: number;
}

export interface ScoreSummary {
  readonly count: number;
  readonly average: number | null;
  readonly distribution: readonly number[];
}

/** GET /feedback/admin/summary?days= */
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

/** GET /feedback/admin/deliveries/:deliveryId */
export interface DeliveryFeedback {
  readonly preference: PreferenceView | null;
  readonly ratings: readonly Rating[];
  readonly problems: readonly Problem[];
  readonly requests: readonly WindowRequest[];
  readonly tips: readonly Tip[];
}
