import { ApiError } from '../api/client';
import type { Job } from '../api/schemas';
import type { VerifyApi } from './api';
import {
  DOCUMENT_TYPES,
  LAST4,
  REFUSAL_REASONS,
  VERIFICATION_METHODS,
  type IdCheckInput,
  type JobChecks,
} from './schemas';

interface Options {
  /** The mock backend's deliveries, which a refused check moves. */
  readonly jobs: Map<string, Job>;
  readonly requireSession: () => void;
}

/** What a test sets for one delivery: a return, an order position, or an age rule. */
export interface MockJobTerms {
  readonly kind?: JobChecks['kind'];
  readonly returnType?: string;
  readonly order?: { readonly position: number; readonly pickups: number };
  readonly verification?: {
    readonly categories: readonly string[];
    readonly minimumAge: number | null;
  };
}

/** The returns and ID check routes in memory, for development and the screen tests. */
export function createMockVerify({ jobs, requireSession }: Options) {
  const terms = new Map<string, MockJobTerms>();
  const outcomes = new Map<string, 'passed' | 'refused'>();
  const checks: { deliveryId: string; input: IdCheckInput }[] = [];
  const photos: string[] = [];
  const flags = { idPhotos: false, askLast4AndExpiry: true, refusalReturns: true };

  const jobOf = (deliveryId: string): Job => {
    requireSession();
    const job = jobs.get(deliveryId);
    if (!job) throw new ApiError(404, 'delivery.not-found');
    return job;
  };

  const view = (deliveryId: string): JobChecks => {
    const found = terms.get(deliveryId) ?? {};
    const outcome = outcomes.get(deliveryId);
    return {
      kind: found.kind ?? 'delivery',
      ...(found.returnType === undefined ? {} : { returnType: found.returnType }),
      ...(found.order === undefined ? {} : { order: found.order }),
      ...(found.verification === undefined
        ? {}
        : {
            verification: {
              categories: [...found.verification.categories],
              minimumAge: found.verification.minimumAge,
              methods: [...VERIFICATION_METHODS],
              documentTypes: [...DOCUMENT_TYPES],
              refusalReasons: [...REFUSAL_REASONS],
              askLast4AndExpiry: flags.askLast4AndExpiry,
              idPhotos: flags.idPhotos,
              ...(outcome === undefined ? {} : { outcome }),
            },
          }),
    };
  };

  const api: VerifyApi = {
    jobChecks: (deliveryId) =>
      new Promise((resolve) => {
        jobOf(deliveryId);
        resolve(view(deliveryId));
      }),
    recordIdCheck: (deliveryId, input) =>
      new Promise((resolve) => {
        const job = jobOf(deliveryId);
        const rule = terms.get(deliveryId)?.verification;
        if (!rule) throw new ApiError(409, 'verification.not-needed');
        if (job.status !== 'AT_DROPOFF') throw new ApiError(409, 'verification.wrong-stage');
        if (input.documentLast4 !== undefined && !LAST4.test(input.documentLast4)) {
          throw new ApiError(400, 'verification.invalid-last4');
        }
        if (input.outcome === 'refused' && input.refusalReason === undefined) {
          throw new ApiError(400, 'verification.reason-required');
        }
        checks.push({ deliveryId, input });
        outcomes.set(deliveryId, input.outcome);
        if (input.outcome === 'refused') {
          const status = flags.refusalReturns ? 'RETURNING' : 'DELIVERY_FAILED';
          jobs.set(deliveryId, { ...job, status });
          resolve({ outcome: 'refused', status });
          return;
        }
        resolve({ outcome: 'passed', status: job.status });
      }),
    uploadIdPhoto: (deliveryId, photo) =>
      new Promise((resolve) => {
        jobOf(deliveryId);
        if (!flags.idPhotos) throw new ApiError(409, 'verification.image-off');
        photos.push(photo.uri);
        resolve({ imageId: `00000000-0000-7000-8000-${String(photos.length).padStart(12, '0')}` });
      }),
  };

  /** What tests read back and set. */
  const inspect = {
    setJobTerms: (deliveryId: string, value: MockJobTerms) => {
      terms.set(deliveryId, value);
    },
    setIdPhotos: (on: boolean) => {
      flags.idPhotos = on;
    },
    idChecks: () => checks,
    idPhotos: () => photos,
  };
  return { api, inspect };
}
