import type { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import type { KeyRequestCounter } from '../application/ports';

/** {@link KeyRequestCounter} on the platform's shared per-subject counters (one-minute window). */
export class PlatformKeyRequestCounter implements KeyRequestCounter {
  constructor(private readonly limits: SubjectRateLimits) {}

  count(subject: string) {
    return this.limits.count('merchant-api-key', `merchant-api:key:${subject}`);
  }
}
