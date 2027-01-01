import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { DeliveryDomainError } from './errors';

// The ID and age check at the drop-off (package 102). A booking names the restricted item
// categories it carries; the Market's list says, per category, whether an ID must be seen and the
// least age. The courier checks the recipient's ID at the door and records the result before
// `delivered`; a refused hand-over is a failed delivery that goes back to the pickup. Only the
// result is kept: never the date of birth, and the ID's last four characters and expiry only
// while the Market keeps them (Privacy Act: collect no more than needed).

export const VERIFICATION_METHODS = ['id-photo', 'id-scan', 'visual'] as const;
export type VerificationMethod = (typeof VERIFICATION_METHODS)[number];

export const DOCUMENT_TYPES = ['driver-licence', 'passport', 'proof-of-age', 'other'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const REFUSAL_REASONS = [
  'no-id',
  'underage',
  'id-expired',
  'id-mismatch',
  'recipient-absent',
  'recipient-refused',
  'other',
] as const;
export type RefusalReason = (typeof REFUSAL_REASONS)[number];

/** One category's rule (config `delivery.verification.categories.<code>`). */
export interface CategoryRule {
  readonly idRequired: boolean;
  /** The least age in whole years; null when only the ID is checked. */
  readonly minimumAge: number | null;
}

/** Config `delivery.verification`. */
export interface VerificationSettings {
  readonly mode: 'off' | 'on';
  readonly categories: Readonly<Record<string, CategoryRule>>;
  readonly methods: readonly VerificationMethod[];
  readonly keepLast4AndExpiry: boolean;
  readonly storeIdImages: boolean;
  readonly imageRetentionDays: number;
  /** A refused hand-over starts the return to the pickup at once. */
  readonly refusalReturns: boolean;
}

export const NO_VERIFICATION: VerificationSettings = Object.freeze({
  mode: 'off',
  categories: {},
  methods: [...VERIFICATION_METHODS],
  keepLast4AndExpiry: false,
  storeIdImages: false,
  imageRetentionDays: 30,
  refusalReturns: true,
});

/** What a delivery asks at the door, fixed at booking (a later settings change leaves it). */
export interface VerificationRequirement {
  readonly categories: readonly string[];
  readonly idRequired: boolean;
  readonly minimumAge: number | null;
}

/**
 * The requirement of a booking's categories: an ID when any category asks for one (a minimum age
 * always needs one), and the highest minimum age. Undefined with no category or the check off. A
 * category the Market does not list is refused, so that a restricted item is never carried
 * unchecked by a typo.
 */
export function requirementFor(
  settings: VerificationSettings,
  categories: readonly string[] | undefined,
): VerificationRequirement | undefined {
  if (categories === undefined || categories.length === 0) return undefined;
  const unique = [...new Set(categories)].sort();
  let idRequired = false;
  let minimumAge: number | null = null;
  for (const code of unique) {
    const rule = Object.hasOwn(settings.categories, code) ? settings.categories[code] : undefined;
    if (rule === undefined) {
      throw new DeliveryDomainError(
        'verification.category-unknown',
        `Item category ${code} is not listed in this Market`,
      );
    }
    if (rule.idRequired || rule.minimumAge !== null) idRequired = true;
    if (rule.minimumAge !== null && (minimumAge === null || rule.minimumAge > minimumAge)) {
      minimumAge = rule.minimumAge;
    }
  }
  if (settings.mode === 'off' || !idRequired) return undefined;
  return { categories: unique, idRequired, minimumAge };
}

/** What the courier reports at the door. Dates are `YYYY-MM-DD`. */
export interface VerificationSubmission {
  readonly outcome: 'passed' | 'refused';
  readonly method: VerificationMethod;
  readonly documentType?: DocumentType;
  /** Read to work out the age; never stored. */
  readonly dateOfBirth?: string;
  readonly documentLast4?: string;
  readonly documentExpiry?: string;
  readonly refusalReason?: RefusalReason;
  /** An ID photo uploaded for this delivery; only while the Market stores ID photos. */
  readonly imageId?: Id<'IdImage'>;
}

/** The check as kept. */
export interface VerificationResult {
  readonly outcome: 'passed' | 'refused';
  readonly method: VerificationMethod;
  readonly documentType: DocumentType | null;
  /** Whether the recipient met the minimum age; null when none applied or not read. */
  readonly ageConfirmed: boolean | null;
  readonly documentLast4: string | null;
  readonly documentExpiry: string | null;
  readonly refusalReason: RefusalReason | null;
  readonly imageId: Id<'IdImage'> | null;
}

const fail = (code: string, message: string): never => {
  throw new DeliveryDomainError(code, message);
};

function plainDate(value: string, code: string): Temporal.PlainDate {
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' });
  } catch {
    return fail(code, 'Dates are written YYYY-MM-DD');
  }
}

/** Whole years between a birth date and a local date. */
export function ageOn(birth: Temporal.PlainDate, today: Temporal.PlainDate): number {
  return birth.until(today, { largestUnit: 'years' }).years;
}

/**
 * Checks what the courier reports against the requirement, on the Market's local date, and
 * answers what is kept. A pass needs an allowed method, the document type, an ID that has not
 * expired and, with a minimum age, a birth date that meets it. A pass that does not meet these is
 * refused (the courier records a refusal instead); a refusal needs its reason.
 */
export function checkVerification(
  settings: VerificationSettings,
  requirement: VerificationRequirement,
  submission: VerificationSubmission,
  today: Temporal.PlainDate,
): VerificationResult {
  if (!settings.methods.includes(submission.method)) {
    fail('verification.method-off', `Checking by ${submission.method} is switched off`);
  }
  if (submission.imageId !== undefined && !settings.storeIdImages) {
    fail('verification.image-off', 'ID photos are not kept in this Market');
  }
  if (
    submission.documentLast4 !== undefined &&
    !/^[A-Za-z0-9]{4}$/u.test(submission.documentLast4)
  ) {
    fail('verification.invalid-last4', 'The last four characters of the ID, letters or digits');
  }
  const expiry =
    submission.documentExpiry === undefined
      ? undefined
      : plainDate(submission.documentExpiry, 'verification.invalid-date');
  const birth =
    submission.dateOfBirth === undefined
      ? undefined
      : plainDate(submission.dateOfBirth, 'verification.invalid-date');
  if (birth !== undefined && Temporal.PlainDate.compare(birth, today) > 0) {
    fail('verification.invalid-date', 'A birth date is in the past');
  }
  const ageConfirmed =
    requirement.minimumAge === null || birth === undefined
      ? null
      : ageOn(birth, today) >= requirement.minimumAge;

  if (submission.outcome === 'passed') {
    if (submission.documentType === undefined) {
      fail('verification.document-required', 'Say which ID was shown');
    }
    if (expiry === undefined) {
      fail('verification.expiry-required', "Enter the ID's expiry date");
    } else if (Temporal.PlainDate.compare(expiry, today) < 0) {
      fail('verification.id-expired', 'The ID has expired: record a refusal');
    }
    if (requirement.minimumAge !== null) {
      if (birth === undefined) fail('verification.birth-date-required', 'Enter the birth date');
      if (ageConfirmed !== true) {
        fail(
          'verification.underage',
          `The recipient must be ${requirement.minimumAge} or older: record a refusal`,
        );
      }
    }
  } else if (submission.refusalReason === undefined) {
    fail('verification.reason-required', 'Say why the hand-over was refused');
  }

  const keep = settings.keepLast4AndExpiry;
  return {
    outcome: submission.outcome,
    method: submission.method,
    documentType: submission.documentType ?? null,
    ageConfirmed,
    documentLast4: keep ? (submission.documentLast4?.toUpperCase() ?? null) : null,
    documentExpiry: keep && expiry !== undefined ? expiry.toString() : null,
    refusalReason: submission.outcome === 'refused' ? (submission.refusalReason ?? null) : null,
    imageId: submission.imageId ?? null,
  };
}

/**
 * The refusal of `delivered` while the delivery asks for a check and the current attempt has no
 * passed one.
 */
export function verificationMissing(
  requirement: VerificationRequirement | undefined,
  passedThisAttempt: boolean,
): { readonly code: string; readonly message: string } | undefined {
  if (requirement === undefined || passedThisAttempt) return undefined;
  return {
    code: 'verification.required',
    message:
      requirement.minimumAge === null
        ? "Check the recipient's ID before the hand-over"
        : `Check the recipient's ID and age (${requirement.minimumAge}+) before the hand-over`,
  };
}
