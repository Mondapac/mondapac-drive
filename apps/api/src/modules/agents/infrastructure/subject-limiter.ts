import type { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import type { LimitedAction, SubjectLimiter } from '../application/ports';

const CLASS_OF = {
  message: 'agents-message',
  'referral-link': 'agents-referral-link',
} as const;

/** {@link SubjectLimiter} on the platform's shared per-subject counters. */
export class PlatformSubjectLimiter implements SubjectLimiter {
  constructor(private readonly limits: SubjectRateLimits) {}

  count(action: LimitedAction, subject: string) {
    return this.limits.count(CLASS_OF[action], `agents:${action}:${subject}`);
  }
}
