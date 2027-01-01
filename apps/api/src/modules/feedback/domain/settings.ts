// The Market's tracking page settings (handoff 95) as the feedback domain reads them: the
// `trackingPage` section of the Market file with its panel overrides (platform
// tracking-page-config.ts; a spec keeps the two lists equal).

/** The problems a recipient may report (codes of the incidents module, handoff 92). */
export const RECIPIENT_PROBLEM_TYPES = [
  'not-received',
  'damaged',
  'wrong-item',
  'missing-item',
  'late',
  'courier-conduct',
  'other',
] as const;
export type RecipientProblemType = (typeof RECIPIENT_PROBLEM_TYPES)[number];

export interface RatingTag {
  readonly code: string;
  readonly label: string;
}

export interface FeedbackSettings {
  readonly actions: {
    readonly instructions: boolean;
    readonly dropPreference: boolean;
    readonly reschedule: boolean;
    readonly redelivery: boolean;
    readonly proofPhoto: boolean;
    readonly reportProblem: boolean;
  };
  readonly preferences: { readonly maxLength: number; readonly maxChanges: number };
  readonly reschedule: {
    readonly minLeadMinutes: number;
    readonly maxDaysAhead: number;
    readonly windowMinutes: number;
    /** `HH:MM`, the Market's local time. */
    readonly dayStart: string;
    readonly dayEnd: string;
    readonly maxRequests: number;
  };
  readonly ratings: {
    readonly recipientEnabled: boolean;
    readonly courierEnabled: boolean;
    readonly windowDays: number;
    readonly reviewAtOrBelow: number;
    readonly commentMaxLength: number;
    readonly tags: {
      readonly delivery: readonly RatingTag[];
      readonly pickup: readonly RatingTag[];
      readonly dropoff: readonly RatingTag[];
    };
  };
  readonly problems: {
    readonly types: readonly RecipientProblemType[];
    readonly maxPerDelivery: number;
    readonly commentMaxLength: number;
  };
  readonly tips: {
    readonly enabled: boolean;
    readonly presetsMinor: readonly number[];
    readonly maxMinor: number;
    readonly windowHours: number;
  };
  readonly languages: readonly string[];
  readonly retention: {
    readonly instructionsDays: number;
    readonly feedbackDays: number;
    readonly proofPhotoDays: number;
  };
}
