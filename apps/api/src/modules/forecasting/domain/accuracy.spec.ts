import { accuracyByDay, accuracyOf } from './accuracy';

describe('forecast accuracy', () => {
  it('measures MAPE over slots with bookings, WAPE and bias over all', () => {
    const accuracy = accuracyOf([
      { date: '2027-03-01', expected: 2, actual: 4 },
      { date: '2027-03-01', expected: 3, actual: 2 },
      { date: '2027-03-01', expected: 1, actual: 0 },
    ]);
    // |2-4|/4 = 0.5, |3-2|/2 = 0.5: MAPE 50. Errors 2+1+1 over 6 booked: WAPE 66.7.
    expect(accuracy).toEqual({
      slots: 3,
      slotsWithBookings: 2,
      expected: 6,
      actual: 6,
      mapePercent: 50,
      wapePercent: 66.7,
      biasPercent: 0,
    });
  });

  it('answers null figures without bookings', () => {
    expect(accuracyOf([{ date: '2027-03-01', expected: 1, actual: 0 }])).toMatchObject({
      mapePercent: null,
      wapePercent: null,
      biasPercent: null,
    });
    expect(accuracyOf([]).slots).toBe(0);
  });

  it('splits by day, oldest first', () => {
    const { total, days } = accuracyByDay([
      { date: '2027-03-02', expected: 4, actual: 2 },
      { date: '2027-03-01', expected: 2, actual: 2 },
    ]);
    expect(days.map((day) => [day.date, day.mapePercent])).toEqual([
      ['2027-03-01', 0],
      ['2027-03-02', 100],
    ]);
    expect(total.biasPercent).toBe(50);
  });
});
