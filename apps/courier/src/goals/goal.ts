import type { Money } from '../api/schemas';

export interface GoalProgress {
  /** 0 to 1, for the ring. */
  readonly fraction: number;
  readonly reached: boolean;
  /** What is still to earn, in minor units (0 once reached). */
  readonly leftMinor: bigint;
}

/**
 * How far today's earnings are toward the courier's own goal (DoorDash's earnings goal tracker).
 * Null when there is no goal, or it is in another currency than today's earnings.
 */
export function goalProgress(today: Money, goal: Money | null): GoalProgress | null {
  if (!goal || goal.currency !== today.currency) return null;
  const target = BigInt(goal.amount);
  if (target <= 0n) return null;
  const earned = BigInt(today.amount) < 0n ? 0n : BigInt(today.amount);
  const reached = earned >= target;
  return {
    fraction: reached ? 1 : Number((earned * 1000n) / target) / 1000,
    reached,
    leftMinor: reached ? 0n : target - earned,
  };
}

/** Decimal places of a currency, as Intl knows them (JPY 0, AUD 2). */
export function fractionDigitsOf(currency: string, locale: string): number {
  return (
    new Intl.NumberFormat(locale, { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}
