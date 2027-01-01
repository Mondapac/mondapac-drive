import { z } from 'zod';

/**
 * Returns, multi-seller orders and the ID check at the door (handoff 102). Objects are not
 * strict, as elsewhere: a newer server may add fields.
 */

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

/** A date as the courier types it and the API takes it. */
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** The last four letters or digits of the document number. */
export const LAST4 = /^[A-Za-z0-9]{4}$/;

export const jobChecks = z.object({
  kind: z.enum(['delivery', 'return']),
  returnType: z.string().optional(),
  /** Only for an order of two or more pickups. */
  order: z.object({ position: z.number().int(), pickups: z.number().int() }).optional(),
  verification: z
    .object({
      categories: z.array(z.string()),
      minimumAge: z.number().int().nullable(),
      // An unknown method, document or reason from a newer server is left out, not an error.
      methods: z
        .array(z.string())
        .transform((all) =>
          all.filter((item): item is VerificationMethod =>
            (VERIFICATION_METHODS as readonly string[]).includes(item),
          ),
        ),
      documentTypes: z
        .array(z.string())
        .transform((all) =>
          all.filter((item): item is DocumentType =>
            (DOCUMENT_TYPES as readonly string[]).includes(item),
          ),
        ),
      refusalReasons: z
        .array(z.string())
        .transform((all) =>
          all.filter((item): item is RefusalReason =>
            (REFUSAL_REASONS as readonly string[]).includes(item),
          ),
        ),
      askLast4AndExpiry: z.boolean(),
      idPhotos: z.boolean(),
      outcome: z.enum(['passed', 'refused']).optional(),
    })
    .optional(),
});
export type JobChecks = z.infer<typeof jobChecks>;
export type JobVerification = NonNullable<JobChecks['verification']>;

export interface IdCheckInput {
  readonly outcome: 'passed' | 'refused';
  readonly method: VerificationMethod;
  readonly documentType?: DocumentType;
  /** Checked by the server and never kept. */
  readonly dateOfBirth?: string;
  readonly documentLast4?: string;
  readonly documentExpiry?: string;
  readonly refusalReason?: RefusalReason;
  readonly imageId?: string;
}

export const recordedIdCheck = z.object({
  outcome: z.enum(['passed', 'refused']),
  status: z.string(),
});
export type RecordedIdCheck = z.infer<typeof recordedIdCheck>;

export const uploadedIdPhoto = z.object({ imageId: z.string() });
