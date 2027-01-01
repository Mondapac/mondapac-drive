import type { TierLevel } from './settings';

/**
 * A courier's tier (handoff 98): the highest level whose `minDeliveries` the courier's completed
 * deliveries in the rolling window reach. Completed deliveries only: never acceptance, declines
 * or ratings (Fair Work, handoff 89 rule 5). Levels rise in deliveries (the settings check it).
 */
export function tierOf(
  deliveries: number,
  levels: readonly TierLevel[],
): { readonly rank: number; readonly level: TierLevel; readonly next: TierLevel | null } {
  let rank = 0;
  levels.forEach((level, index) => {
    if (deliveries >= level.minDeliveries) rank = index;
  });
  return { rank, level: levels[rank]!, next: levels[rank + 1] ?? null };
}
