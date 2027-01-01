// A per-address request budget of the tracking page (package 54), in front of the API's own
// per-address limit, so a scraper guessing tokens is slowed at the edge. Fixed one-minute
// windows in process memory: enough for one instance; the API's limit is the shared one.

export interface RateLimiter {
  /** Whether `key` may make one more request at `nowMs`. */
  take(key: string, nowMs: number): boolean;
}

export function fixedWindowLimiter(
  limit: number,
  windowMs = 60_000,
  maxKeys = 50_000,
): RateLimiter {
  let windowStart = 0;
  let counts = new Map<string, number>();
  return {
    take(key, nowMs) {
      if (nowMs - windowStart >= windowMs) {
        windowStart = nowMs;
        counts = new Map();
      }
      const used = counts.get(key);
      if (used === undefined && counts.size >= maxKeys) {
        // Full: forget the oldest addresses only, never every bucket (Hassan L2, 54).
        const oldest = counts.keys().next().value;
        if (oldest !== undefined) counts.delete(oldest);
      }
      if ((used ?? 0) >= limit) return false;
      counts.set(key, (used ?? 0) + 1);
      return true;
    },
  };
}

/** Page loads and live channels per address per minute. */
export const pageLimiter = fixedWindowLimiter(60);

/** Feedback writes per address per minute (package 95): a person needs a handful. */
export const feedbackLimiter = fixedWindowLimiter(20);
