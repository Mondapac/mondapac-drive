// How well past forecasts matched the bookings that came (handoff 100). Each day ahead, the
// forecast of the next day's slots is kept (a snapshot); later each kept slot is set against the
// bookings counted in it. Pure.
//
// MAPE (mean absolute percentage error) is the mean of |forecast - actual| / actual over the
// slots that had bookings (a slot with none cannot be divided by). WAPE (weighted) divides the
// sum of the errors by the sum of the bookings, so quiet slots weigh less; bias is the sum of
// forecast less actual over the sum of actual (positive: the forecast ran high).

export interface ForecastPair {
  /** The local day of the slot. */
  readonly date: string;
  readonly expected: number;
  readonly actual: number;
}

export interface Accuracy {
  /** Slots compared. */
  readonly slots: number;
  /** Slots that had bookings (MAPE's denominator). */
  readonly slotsWithBookings: number;
  readonly expected: number;
  readonly actual: number;
  /** Percent, one decimal; null without a slot that had bookings. */
  readonly mapePercent: number | null;
  readonly wapePercent: number | null;
  readonly biasPercent: number | null;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

export function accuracyOf(pairs: readonly ForecastPair[]): Accuracy {
  let expected = 0;
  let actual = 0;
  let absolute = 0;
  let percentSum = 0;
  let withBookings = 0;
  for (const pair of pairs) {
    expected += pair.expected;
    actual += pair.actual;
    absolute += Math.abs(pair.expected - pair.actual);
    if (pair.actual > 0) {
      withBookings += 1;
      percentSum += Math.abs(pair.expected - pair.actual) / pair.actual;
    }
  }
  return {
    slots: pairs.length,
    slotsWithBookings: withBookings,
    expected: round1(expected),
    actual,
    mapePercent: withBookings === 0 ? null : round1((percentSum / withBookings) * 100),
    wapePercent: actual === 0 ? null : round1((absolute / actual) * 100),
    biasPercent: actual === 0 ? null : round1(((expected - actual) / actual) * 100),
  };
}

/** The accuracy of the whole period and of each local day in it (oldest first). */
export function accuracyByDay(pairs: readonly ForecastPair[]): {
  readonly total: Accuracy;
  readonly days: readonly ({ readonly date: string } & Accuracy)[];
} {
  const byDay = new Map<string, ForecastPair[]>();
  for (const pair of pairs) byDay.set(pair.date, [...(byDay.get(pair.date) ?? []), pair]);
  return {
    total: accuracyOf(pairs),
    days: [...byDay.keys()].sort().map((date) => ({ date, ...accuracyOf(byDay.get(date) ?? []) })),
  };
}
